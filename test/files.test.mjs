import assert from 'node:assert/strict'
import {
  mkdirSync,
  mkdtempSync,
  linkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, parse } from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { strToU8, zipSync } from 'fflate'
import { readProjectFile } from '../backend/files.mjs'
import { groupConfig, Store } from '../backend/store.mjs'

function fixture(t, policy = 'custom') {
  const home = mkdtempSync(join(tmpdir(), 'coagent-file-'))
  const cwd = join(home, '中文 Project')
  const other = cwd + '-other'
  mkdirSync(cwd)
  mkdirSync(other)
  const store = new Store(join(home, 'data'))
  t.after(() => {
    store.close()
    rmSync(home, { recursive: true, force: true, maxRetries: 3 })
  })
  const group = groupConfig(
    {
      name: '文件',
      members: ['codex', 'claude'],
      scope: policy,
      roots: [cwd],
    },
    [],
  )
  store.save(group)
  function write(path, data = '示例') {
    const file = join(cwd, path)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, data)
    return file
  }
  function read(path, extra = {}) {
    return readProjectFile(store, { gid: group.id, cwd, path, ...extra })
  }
  return { cwd, other, write, read, group, store }
}

test('missing in-project files report a recoverable missing link without revealing the path', async (t) => {
  const { read } = fixture(t)
  await assert.rejects(read('_work/Sample-Notes.pdf'), { message: '原链接指向的文件不存在。' })
})

test('previews local and encoded paths with Chinese characters, spaces and line markers', async (t) => {
  const { read, write, cwd } = fixture(t)
  const raw = '## 项目\r\n\r\n第一步'
  const path = '子目录/进度 1.MD'
  const file = write(path, raw)
  // The desk stores the canonical cwd, while an agent can return an 8.3 path.
  const longCwd = realpathSync.native(cwd)
  assert.equal((await read(file, { cwd: longCwd })).name, basename(file))
  for (const link of [
    file,
    realpathSync.native(file),
    file.replaceAll('\\', '/'),
    './' + path,
    encodeURI(path),
    encodeURIComponent(file),
    path + ':42',
    path + ':42:3',
    path + '#L42-L50',
    pathToFileURL(file).href + '#L42',
    encodeURIComponent(pathToFileURL(file).href + ':42:3'),
    encodeURIComponent(path + '#L42'),
  ]) {
    assert.deepEqual(
      await read(link),
      {
        name: basename(file),
        mime: 'text/markdown',
        type: 'markdown',
        data: Buffer.from(raw).toString('base64'),
        size: Buffer.byteLength(raw),
      },
      link,
    )
  }
})

test('absolute links under the selected spelling still respect nested custom roots', async (t) => {
  const { cwd, store, group, read, write } = fixture(t)
  const nested = join(cwd, '内层 Project')
  const file = write('内层 Project/file.txt')
  store.save(groupConfig({ ...group, roots: [cwd, nested] }, [group]))
  for (const link of [file, realpathSync.native(file), pathToFileURL(file).href]) {
    assert.equal((await read(link, { cwd: nested })).name, 'file.txt')
    await assert.rejects(read(link), /项目范围/)
  }
})

test('requires a saved active group and a real project directory within the current scope', async (t) => {
  const { read, write, group, store, other, cwd } = fixture(t)
  const file = write('file.txt')
  for (const dir of ['', '.', file, other, join(cwd, 'gone'), parse(cwd).root])
    await assert.rejects(read(file, { cwd: dir }))
  await assert.rejects(read(file, { gid: 'forged' }))
  await assert.rejects(read(file, { cwd: other, scope: 'global', roots: [other] }))
  store.save({ ...group, paused: true })
  await assert.rejects(read(file), /启用/)
})

for (const policy of ['project', 'global']) {
  test(policy + ' keeps ordinary subfolders, rejects sibling projects and nested repositories', async (t) => {
    const { cwd, read, other, write } = fixture(t, policy)
    write('src/entry.ts')
    write('notes.md')
    writeFileSync(join(other, 'outside.txt'), 'outside')
    assert.equal((await read('src/entry.ts')).type, 'text')
    await assert.rejects(read(join(other, 'outside.txt')))
    await assert.rejects(read('../notes.md', { cwd: join(cwd, 'src') }))
    mkdirSync(join(cwd, '.git'))
    assert.equal((await read('../notes.md', { cwd: join(cwd, 'src') })).name, 'notes.md')
    write('nested/.git', 'gitdir: elsewhere')
    write('nested/work/doc.md')
    await assert.rejects(read('nested/work/doc.md'))
    assert.equal((await read('work/doc.md', { cwd: join(cwd, 'nested') })).type, 'markdown')
    await assert.rejects(read('../../notes.md', { cwd: join(cwd, 'nested/work') }))
  })
}

test('custom scope observes both outer and inner project boundaries', async (t) => {
  const { cwd, store, group, read, write } = fixture(t)
  const nested = join(cwd, 'inner')
  write('outer.txt')
  write('inner/doc.txt')
  store.save(groupConfig({ ...group, roots: [cwd, nested] }, [group]))
  await assert.rejects(read('inner/doc.txt'))
  await assert.rejects(read('../outer.txt', { cwd: nested }))
  assert.equal((await read('doc.txt', { cwd: nested })).name, 'doc.txt')
})

test('blocks network and device paths, ADS, unsupported files, private names and traversal', async (t) => {
  const { cwd, other, read, write } = fixture(t)
  write('ok.md')
  writeFileSync(join(other, 'outside.md'), 'outside')
  const forbidden = [
    '.env.json',
    '.env.local.md',
    '.git/HEAD.txt',
    'logs/.ssh/readme.md',
    'credentials.json',
    'API_KEY.txt',
    'settings/secrets.yaml',
    'id_rsa.txt',
    'vault/private.key.md',
    'malware.exe',
    'disk.iso',
    'book.xlsm',
    'unknown.xyz',
  ]
  for (const path of forbidden) write(path)
  mkdirSync(join(cwd, 'folder.txt'))
  for (const path of [
    ...forbidden,
    'folder.txt',
    'ok.md:stream.txt',
    'ok.md::$DATA',
    'ok.md%3Aprivate.txt',
    'ok.md\0.txt',
    'ok.md\n',
    'C:relative.md',
    'NUL.txt',
    'https://server/ok.md',
    'data:text/plain,ok.md',
    '//server/share/name.md',
    '\\\\server\\share\\name.md',
    '\\\\?\\C:\\name.md',
    '\\\\.\\pipe\\test',
    '%5C%5Cserver%5Cfile.md',
    'file://server/share/name.md',
    'file:////server/share/name.md',
    join(other, 'outside.md'),
    '../' + basename(other) + '/outside.md',
    '%2e%2e/' + basename(other) + '/outside.md',
    pathToFileURL(join(other, 'outside.md')).href,
    '',
    undefined,
    null,
    [],
    {},
  ])
    await assert.rejects(read(path), undefined, String(path))
})

test('junctions, symlinks and hard links cannot point at files outside the project', async (t) => {
  const { cwd, other, read } = fixture(t)
  const outside = join(other, 'outside.txt')
  writeFileSync(outside, 'outside')
  symlinkSync(other, join(cwd, 'link'), process.platform === 'win32' ? 'junction' : 'dir')
  linkSync(outside, join(cwd, 'hard.txt'))
  await assert.rejects(read('link/outside.txt'))
  await assert.rejects(read('hard.txt'))
  if (process.platform !== 'win32') {
    symlinkSync(outside, join(cwd, 'link.txt'))
    await assert.rejects(read('link.txt'))
  }
})

test('scripts and HTML/SVG are inert text, binary types require their own signatures and size limits', async (t) => {
  const { read, write } = fixture(t)
  for (const ext of ['js', 'py', 'ps1', 'svg', 'html']) {
    const source = '<script>alert(1)</script>'
    const file = await read(write('source.' + ext, source))
    assert.equal(file.type, 'text')
    assert.equal(file.mime, 'text/plain')
    assert.equal(Buffer.from(file.data, 'base64').toString(), source)
  }
  for (const [ext, body, expected] of [
    ['pdf', '%PDF-1.7\n', 'pdf'],
    ['png', '\x89PNG\r\n\x1a\n', 'image'],
    ['csv', 'a,b\n1,2', 'table'],
    ['tsv', 'a\tb', 'table'],
    ['mp3', 'ID3', 'audio'],
    ['mp4', '\0\0\0\x18ftypisom', 'video'],
    ['rtf', '{\\rtf1 hello}', 'download'],
  ]) {
    const content = Buffer.from(body, 'latin1')
    const item = await read(write('result.' + ext, content))
    assert.equal(item.type, expected)
    assert.deepEqual(Buffer.from(item.data, 'base64'), content)
  }
  for (const ext of ['pdf', 'png', 'jpg', 'mp4', 'xlsx', 'pptx', 'docx'])
    await assert.rejects(read(write('fake.' + ext, '<script>bad()</script>')))
  await assert.rejects(read(write('bad.txt', Buffer.from([0, 1, 2]))))
  const large = write('large.txt')
  truncateSync(large, 2 * 1024 * 1024 + 1)
  await assert.rejects(read(large), /2 MiB/)
})

test('keeps UTF-8, BOM-marked UTF-16 and GB18030 Chinese table bytes intact and rejects malformed text', async (t) => {
  const { read, write } = fixture(t)
  const utf16 = Buffer.from('\ufeff中文,1\r\n', 'utf16le')
  const gb = Buffer.from([0xd6, 0xd0, 0xce, 0xc4, 44, 49, 13, 10])
  for (const data of [Buffer.from('中文,1\r\n'), utf16, Buffer.from(utf16).swap16(), gb]) {
    const output = await read(write('成绩.csv', data))
    assert.equal(output.type, 'table')
    assert.deepEqual(Buffer.from(output.data, 'base64'), data)
  }
  for (const data of [
    Buffer.from([0xff, 0xfe, 0x61]),
    Buffer.from([0xef, 0xbb, 0xbf, 0xd6, 0xd0]),
    Buffer.from([0xd6, 0xd0, 0x01]),
    Buffer.from([0x81]),
    Buffer.from('-----BEGIN RSA PRIVATE KEY-----'),
  ])
    await assert.rejects(read(write('bad.txt', data)))
})

test('recognizes the Office document kind before the Office parser runs, never labels arbitrary ZIPs as documents', async (t) => {
  const { read, write } = fixture(t)
  const xml = strToU8('<item>示例</item>')
  for (const [part, ext, type] of [
    ['word/document.xml', 'docx', 'docx'],
    ['xl/worksheets/sheet1.xml', 'xlsx', 'xlsx'],
    ['ppt/slides/slide1.xml', 'pptx', 'pptx'],
    ['content.xml', 'odt', 'download'],
  ]) {
    const data = zipSync({ [part]: xml })
    const file = await read(write('项目.' + ext, data))
    assert.equal(file.type, type)
    assert.deepEqual(Buffer.from(file.data, 'base64'), Buffer.from(data))
  }
  await assert.rejects(read(write('wrong.xlsx', zipSync({ 'unrelated.xml': xml }))))
  await assert.rejects(
    read(write('macro.docx', zipSync({ 'word/document.xml': xml, 'word/vbaProject.bin': xml }))),
  )
})
