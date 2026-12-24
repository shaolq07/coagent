import test from 'node:test'
import assert from 'node:assert/strict'
import { marked } from 'marked'
import { parseMarkdown, replyPaths } from '../ui/file-links.mjs'

test('abbreviated links keep the entire directory suffix and use sibling references from this reply', () => {
  const message = [
    '**`_work/Sample-Notes.pdf`**',
    '`demo/final/notes/_work/coverage.md:5–12`',
    '`demo/final/notes/_work/audit.json:1–20`',
    '[另一份](demo/final/notes/Sample-Notes.pdf)',
    '[其他](a/another_work/a.md)',
  ].join('\n')
  assert.deepEqual(replyPaths(message, '_work/Sample-Notes.pdf'), ['demo/final/notes/_work/Sample-Notes.pdf'])
  assert.deepEqual(replyPaths(message, 'notes\\_work\\文件 A.pdf'), ['demo/final/notes/_work/文件 A.pdf'])
  const two = '[甲](a/_work/notes.md) 和 `b\\_work\\notes.md:1:5`'
  assert.deepEqual(replyPaths(two, './_work/new.md'), ['a/_work/new.md', 'b/_work/new.md'])
})

test('no guesses from filenames alone, non-local or unsafe paths or fenced examples', () => {
  const message = '`src/_work/notes.md`'
  for (const path of [
    'notes.pdf',
    '/foo/_work/doc.pdf',
    '../_work/doc.pdf',
    '_work/../doc.pdf',
    '_work/%2e%2e/file.pdf',
    'D:\\_work\\doc.pdf',
  ]) {
    assert.deepEqual(replyPaths(message, path), [])
  }
  const unrelated = [
    '`../_work/test.md`',
    '`D:/notes/_work/test.md`',
    '`//server/share/_work/test.md`',
    '[remote](https://example.com/_work/test.md)',
    '',
    '```',
    'sample/_work/test.md',
    '```',
  ].join('\n')
  assert.deepEqual(replyPaths(unrelated, '_work/doc.pdf'), [])
})

function files(text) {
  const refs = []
  marked.walkTokens(parseMarkdown(text), (t) => {
    if (t.type === 'localFile') refs.push([t.text, t.path])
  })
  return refs
}

test('Windows file links preserve the original destination and display only the label', () => {
  const pdf = 'D:/lab2.1/course/中文课程/final/print/paper.pdf'
  const draft = 'C:\\新 项目\\_draft\\文档 (修订 (2)).docx'
  const image = 'D:/图表/结果 (1).png'
  const text =
    '**[点击打开 / 下载 paper.pdf](' + pdf + ')**、[`草稿`](' + draft + ') ![示意图](<' + image + '>)'
  assert.deepEqual(files(text), [
    ['点击打开 / 下载 paper.pdf', pdf],
    ['草稿', draft],
    ['示意图', image],
  ])
  assert.deepEqual(files('[说明](D:\\_work\\笔记.md "查看")'), [['说明', 'D:\\_work\\笔记.md']])
})

test('file URLs, local reference links and relative source locations survive nested Markdown', () => {
  const text = [
    '> [原稿](file:///C:/docs/%E6%96%87%20A.pdf)',
    '',
    '- [源码](src/main.js:42:1)',
    '- [说明](README.md)',
    '- [第二章](../notes/写作 计划 (1).md)',
    '',
    '| 附件 |',
    '| --- |',
    '| [配置](/opt/demo/config.json#L7) |',
    '| [详情][report] |',
    '',
    '[report]: ./out/analysis.pdf',
    '',
    '<file:///D:/demo/hello%20world.txt>',
  ].join('\n')
  assert.deepEqual(files(text), [
    ['原稿', 'file:///C:/docs/%E6%96%87%20A.pdf'],
    ['源码', 'src/main.js:42:1'],
    ['说明', 'README.md'],
    ['第二章', '../notes/写作 计划 (1).md'],
    ['配置', '/opt/demo/config.json#L7'],
    ['详情', './out/analysis.pdf'],
    ['hello world.txt', 'file:///D:/demo/hello%20world.txt'],
  ])
})

test('paths in prose and inline code keep punctuation and exclude line numbers from the display name', () => {
  const text =
    '文件：D:\\_work\\课程 资料 (1).pdf，`D:/输出/结果 A.pdf`。\n' +
    '打开 ./data/图表.png、/home/me/src/lib.c:12:3 或 src/utils.js#L15-L21。\n' +
    '其他文件 file:///C:/my%20file.txt 和 D:/目录/备份.tar.gz.'
  assert.deepEqual(files(text), [
    ['课程 资料 (1).pdf', 'D:\\_work\\课程 资料 (1).pdf'],
    ['结果 A.pdf', 'D:/输出/结果 A.pdf'],
    ['图表.png', './data/图表.png'],
    ['lib.c', '/home/me/src/lib.c:12:3'],
    ['utils.js', 'src/utils.js#L15-L21'],
    ['my file.txt', 'file:///C:/my%20file.txt'],
    ['备份.tar.gz', 'D:/目录/备份.tar.gz'],
  ])
  assert.equal(parseMarkdown(text)[0].tokens.at(-1).text, '.')
  assert.deepEqual(files('请看D:/项目/src/demo.ts#L2C1-L4C8 和 /C:/项目/说明.md。'), [
    ['demo.ts', 'D:/项目/src/demo.ts#L2C1-L4C8'],
    ['说明.md', '/C:/项目/说明.md'],
  ])
  assert.deepEqual(files('项目 D:/demo/_notes_/图样.pdf。'), [['图样.pdf', 'D:/demo/_notes_/图样.pdf']])
})

test('web links, remote shares, HTML, shell commands and code examples are not local file buttons', () => {
  const input = [
    'https://example.org/link.txt [D:/file.pdf](https://example.org/shared.pdf)',
    '![remote](https://example.org/file.png) [引用](#abc.md) [mail](mailto:tester@example.org)',
    '[危险](javascript:alert(1)) [远程](//server/file.txt) [远程](file://host/a.pdf)',
    '\\\\server\\files\\remote.pdf file://host/remote.pdf `file:////host/path.md`',
    '`_draft` `data.result` `node src/task.js` `/help` a / b',
    '<img src="file:///D:/test.png">',
    '',
    '```md',
    '[本地](C:/资料/未解析.pdf) D:/file.txt ./demo.md',
    '```',
  ].join('\n')
  assert.deepEqual(files(input), [])
  assert.equal(parseMarkdown(input)[0].tokens[0].type, 'link')
  assert.equal(parseMarkdown(input).at(-1).type, 'code')
})
