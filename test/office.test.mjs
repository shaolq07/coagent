import { test } from 'node:test'
import assert from 'node:assert/strict'
import { strToU8, zipSync } from 'fflate'
import { previewOffice } from '../backend/office.mjs'

function fixture(parts, level = 6) {
  return Buffer.from(
    zipSync(
      Object.fromEntries(
        Object.entries(parts).map(([name, content]) => [
          name,
          typeof content === 'string' ? strToU8(content) : content,
        ]),
      ),
      { level },
    ),
  )
}
const word = (content) => '<w:document><w:body>' + content + '</w:body></w:document>'
const paragraph = (text) => '<w:p><w:r><w:t>' + text + '</w:t></w:r></w:p>'
const document = (content) => fixture({ 'word/document.xml': word(content) })
const slide = (text) => '<p:sld><a:p><a:r><a:t>' + text + '</a:t></a:r></a:p></p:sld>'

test('DOCX extracts styled runs, line breaks and Chinese text as plain paragraphs', () => {
  const doc = fixture({
    'word/document.xml': word(
      '<w:p><w:r><w:t>会议 &amp; </w:t></w:r><w:r><w:t>记录</w:t><w:br/><w:t>第一行</w:t><w:tab/><w:t>第二列</w:t></w:r></w:p>' +
        '<w:p><w:instrText>DO NOT RUN</w:instrText></w:p>' +
        paragraph('&lt;script&gt;纯文本&lt;/script&gt;'),
    ),
    'word/_rels/document.xml.rels':
      '<Relationships><Relationship Id="rId1" Type="urn:rel/hyperlink" Target="https://example.invalid/" TargetMode="External"/></Relationships>',
    'word/media/image1.png': new Uint8Array([255, 255]),
  })
  assert.deepEqual(previewOffice('docx', doc), {
    sections: [{ title: '正文', paragraphs: ['会议 & 记录\n第一行\t第二列', '<script>纯文本</script>'] }],
    truncated: false,
  })
})

test('XLSX follows workbook order, preserves sparse cells and row gaps, reads cached values only', () => {
  const book = fixture(
    {
      'xl/workbook.xml':
        '<workbook><sheets><sheet name="进度" sheetId="3" r:id="B"/><sheet name="明细" r:id="A"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels':
        '<Relationships><Relationship Id="A" Target="worksheets/sheet1.xml"/><Relationship Id="B" Target="/xl/worksheets/sheet3.xml"/></Relationships>',
      'xl/sharedStrings.xml':
        '<sst><si><r><t>已</t></r><r><t>完成</t></r><rPh><t>ignore</t></rPh></si></sst>',
      'xl/worksheets/sheet1.xml':
        '<worksheet><sheetData><row><c t="b"><v>1</v></c><c><f>1+1</f><v>2</v></c><c><f>NEVER_EXECUTE()</f></c></row></sheetData></worksheet>',
      'xl/worksheets/sheet3.xml':
        '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="inlineStr"><is><t>阶段</t><t>一</t></is></c><c r="D1"/></row><row r="3"><c r="B3"><v>42</v></c></row></sheetData></worksheet>',
    },
    0,
  )
  assert.deepEqual(previewOffice('xlsx', book), {
    sections: [
      { title: '进度', rows: [['已完成', '', '阶段一', ''], [], ['', '42']] },
      { title: '明细', rows: [['TRUE', '2', '']] },
    ],
    truncated: false,
  })
})

test('PPTX follows presentation relationships, not archive or filename order', () => {
  const slides = {
    'ppt/slides/slide2.xml': slide('第二张'),
    'ppt/slides/slide10.xml': slide('第一张'),
  }
  const deck = fixture({
    ...slides,
    'ppt/presentation.xml':
      '<p:presentation><p:sldIdLst><p:sldId id="1" r:id="first"/><p:sldId id="2" r:id="next"/></p:sldIdLst></p:presentation>',
    'ppt/_rels/presentation.xml.rels':
      '<Relationships><Relationship Id="first" Target="slides/slide10.xml"/><Relationship Id="next" Target="slides/slide2.xml"/></Relationships>',
  })
  assert.deepEqual(previewOffice('pptx', deck).sections, [
    { title: '第 1 页', paragraphs: ['第一张'] },
    { title: '第 2 页', paragraphs: ['第二张'] },
  ])
  assert.equal(previewOffice('pptx', fixture(slides)).sections[0].paragraphs[0], '第二张')
})

test('output limits bound large text, sparse tables and slide counts', () => {
  const text = previewOffice('docx', document(paragraph('x'.repeat(17000))))
  assert.equal(text.truncated, true)
  assert.equal(text.sections[0].paragraphs[0].length, 16000)
  const sparse = previewOffice(
    'xlsx',
    fixture({
      'xl/worksheets/sheet1.xml':
        '<worksheet><row r="1"><c r="XFD1"><v>1</v></c></row><row r="1048576"/></worksheet>',
    }),
  )
  assert.equal(sparse.truncated, true)
  assert.deepEqual(sparse.sections[0].rows, [[]])
  const deck = previewOffice(
    'pptx',
    fixture(
      Object.fromEntries(
        Array.from({ length: 40 }, (_, i) => ['ppt/slides/slide' + (i + 1) + '.xml', slide(String(i))]),
      ),
    ),
  )
  assert.equal(deck.truncated, true)
  assert.equal(deck.sections.length, 32)
  const total = previewOffice('docx', document(paragraph('好'.repeat(15000)).repeat(10)))
  assert.equal(total.truncated, true)
  assert.equal(total.sections[0].paragraphs.join('').length, 120000)
})

test('spreadsheet relationship targets cannot escape the worksheets collection', () => {
  const book = fixture({
    'xl/workbook.xml': '<workbook><sheets><sheet name="A" r:id="s"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels':
      '<Relationships><Relationship Id="s" Target="../word/document.xml"/></Relationships>',
    'word/document.xml': word(paragraph('other content')),
  })
  assert.throws(() => previewOffice('xlsx', book), /外部/)
})

test('Office preview rejects external objects, file or script links, entity declarations and traversal', () => {
  const doc = { 'word/document.xml': word(paragraph('test')) }
  for (const target of [
    'file:///etc/example',
    'javascript:alert(1)',
    '//example.invalid/data',
    'https://example.invalid/template',
  ]) {
    const rels =
      '<Relationships><Relationship Id="a" TargetMode="External" Target="' + target + '"/></Relationships>'
    assert.throws(
      () => previewOffice('docx', fixture({ ...doc, 'word/_rels/document.xml.rels': rels })),
      /外部/,
    )
  }
  assert.throws(() => previewOffice('docx', fixture({ ...doc, '../unsafe.xml': '<x/>' })), /外部/)
  const xml = '<!DOCTYPE doc [<!ENTITY entity SYSTEM "file:///invalid">]>' + word(paragraph('&entity;'))
  for (const payload of [xml, Buffer.from('\ufeff' + xml, 'utf16le')])
    assert.throws(() => previewOffice('docx', fixture({ 'word/document.xml': payload })), /XML/)
  assert.throws(() => previewOffice('docx', document('<deep>'.repeat(100) + '</deep>'.repeat(100))), /复杂/)
  assert.throws(
    () => previewOffice('docx', document('<secret>PRIVATE</bad>')),
    (e) => !e.message.includes('PRIVATE'),
  )
})

test('Office preview enforces source, declared and actual decompression limits and checksums', () => {
  assert.throws(() => previewOffice('docx', Buffer.alloc(20 * 1024 * 1024 + 1)), /过大/)
  assert.throws(() => previewOffice('docx', Buffer.from('not a zip')))
  const sample = document(paragraph('z'.repeat(64000)))
  const dir = sample.readUInt32LE(sample.length - 6)
  for (const [field, value] of [
    [24, 9 * 1024 * 1024],
    [24, 128],
    [16, 0],
    [42, 0xffffffff],
  ]) {
    const corrupt = Buffer.from(sample)
    corrupt.writeUInt32LE(value, dir + field)
    assert.throws(() => previewOffice('docx', corrupt))
  }
})
