import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { strToU8, zipSync } from 'fflate'
import { Store, groupConfig } from '../backend/store.mjs'

const home = mkdtempSync(join(tmpdir(), 'coagent-previews-'))
const data = join(home, 'data')
const project = join(home, '中文项目')
mkdirSync(project)
const packaged = process.argv.includes('--packaged')
const version = JSON.parse(readFileSync('package.json', 'utf8')).version
const cwd = packaged
  ? resolve(process.env.COAGENT_TEST_PACKAGE || join('release', 'v' + version, 'CoAgent'))
  : resolve('.')
let app, browser
const executablePath = [
  process.env.CHROME_PATH,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/chromium',
].find((p) => p && existsSync(p))
try {
  browser = await chromium.launch({ executablePath, headless: true })
  const fixture = await browser.newPage()
  await fixture.setContent(
    '<h1>CoAgent preview</h1><p>First page</p><h2 style="break-before:page">Page 2</h2>',
  )
  const pdf = await fixture.pdf()
  writeFileSync(join(project, '资料 (第2版).pdf'), pdf)
  const draft = 'demo/final/notes/_work/Sample-Notes.pdf'
  mkdirSync(dirname(join(project, draft)), { recursive: true })
  writeFileSync(join(project, draft), pdf)
  writeFileSync(join(project, 'demo/final/notes/Sample-Notes.pdf'), 'different draft')
  mkdirSync(join(project, 'b/_out'), { recursive: true })
  writeFileSync(join(project, 'b/_out/result.md'), '## 正确的版本')
  await fixture.screenshot({ path: join(project, '结果.png') })
  await fixture.close()
  writeFileSync(join(project, '示例.csv'), '名称,数量\n"订单,一",17')
  writeFileSync(join(project, '记录.md'), '## 表格摘录\n\n**这是正文**')
  writeFileSync(
    join(project, '结果.docx'),
    zipSync({
      'word/document.xml': strToU8(
        '<w:document><w:body><w:p><w:r><w:t>文档内容</w:t></w:r></w:p></w:body></w:document>',
      ),
    }),
  )
  writeFileSync(join(project, 'index.html'), '<script>alert(1)</script>')
  writeFileSync(join(home, 'outside.txt'), 'other project')
  const s = new Store(data)
  const group = groupConfig(
    {
      name: '预览测试',
      members: ['dsh', 'antigravity'],
      scope: 'custom',
      roots: [project],
      history: false,
      inject: true,
      live: true,
    },
    [],
  )
  s.save(group)
  const message = [
    '**最新版本**（PDF，2 页）',
    '[点击打开 / 下载 资料.pdf](' + project.replaceAll('\\', '/') + '/资料 (第2版).pdf)',
    '[数据表](示例.csv) · [说明](记录.md) · [正文](结果.docx) · [图片](结果.png) · [源码](index.html) · [越界](../outside.txt)',
    '**`_work/Sample-Notes.pdf`** 参见 `demo/final/notes/_work/coverage.md:5–7`',
    '[同名](_out/result.md) 见 `a/_out/ref.txt` 和 `b/_out/ref.txt`',
  ].join('\n\n')
  for (const [role, text] of [
    ['user', '请把最新的结果发给我'],
    ['assistant', message],
  ])
    s.record(group, { agent: 'dsh', cwd: project, role, text, at: Date.now(), session: 'test' }, 'desk')
  s.close()
  app = spawn(
    packaged ? join(cwd, 'node.exe') : process.execPath,
    ['--disable-warning=ExperimentalWarning', 'backend/main.mjs', 'desktop'],
    {
      cwd,
      stdio: 'pipe',
      windowsHide: true,
      env: { ...process.env, COAGENT_DATA: data, COAGENT_HOME: home },
    },
  )
  const [url] = await once(createInterface({ input: app.stdout }), 'line')
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  const errors = []
  const paths = []
  page.context().on('request', (r) => paths.push(new URL(r.url()).pathname))
  function collect(p) {
    p.setDefaultTimeout(14000)
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text())
    })
  }
  collect(page)
  await page.goto(url)
  const button = (name) => page.getByRole('button', { name, exact: true })
  await button('进入协作台').click()
  await button('已同步问答').click()
  const link = (label) => page.locator('.fileLink').filter({ hasText: label })
  const dialog = page.locator('.fileDialog')
  await link('点击打开').waitFor()
  assert.equal(paths.includes('/api/previewFile'), false)
  await link('点击打开').click()
  await dialog.getByLabel('PDF 第 1 页').waitFor()
  const size = await dialog.locator('canvas').evaluate((el) => [el.width, el.height])
  assert.ok(size[0] > 500 && size[1] > 500)
  await button('下一页 PDF').click()
  await dialog.getByLabel('PDF 第 2 页').waitFor()
  await button('上一页 PDF').click()
  await dialog.getByLabel('PDF 第 1 页').waitFor()
  await page.screenshot({ path: resolve('.local/preview-pdf.png') })
  const opened = page.context().waitForEvent('page')
  await button('新窗口预览').click()
  const popup = await opened
  collect(popup)
  await popup.getByLabel('PDF 第 1 页').waitFor()
  assert.equal(await popup.evaluate(() => window.opener === null && !sessionStorage.keyCoagent), true)
  const download = page.waitForEvent('download')
  await button('下载').click()
  const dl = await download
  assert.deepEqual(readFileSync(await dl.path()), pdf)
  await button('关闭预览').click()
  await popup.getByLabel('下一页 PDF').click()
  await popup.getByLabel('PDF 第 2 页').waitFor()
  await popup.close()
  for (const [label, selector, match] of [
    ['数据表', 'td', '订单,一'],
    ['说明', 'strong', '这是正文'],
    ['正文', '.paper p', '文档内容'],
    ['源码', 'pre', '<script>alert(1)</script>'],
  ]) {
    await link(label).click()
    await dialog.locator(selector).filter({ hasText: match }).waitFor()
    await page.keyboard.press('Escape')
  }
  await page.setViewportSize({ width: 390, height: 850 })
  await link('图片').click()
  await dialog.locator('img').waitFor()
  assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth))
  await button('关闭预览').click()
  assert.deepEqual(errors, [])
  await link('越界').click()
  await dialog.getByRole('alert').waitFor()
  assert.doesNotMatch(await dialog.innerText(), /other project/)
  await dialog.getByLabel('文件路径').fill('记录.md')
  await button('重新预览').click()
  await dialog.locator('strong').filter({ hasText: '这是正文' }).waitFor()
  await button('关闭预览').click()
  await link('同名').click()
  await dialog.getByRole('alert').waitFor()
  assert.equal(await dialog.locator('.previewRetry button[type=button]').count(), 2)
  assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth))
  await button('b/_out/result.md').click()
  await dialog.getByText('正确的版本').waitFor()
  await button('关闭预览').click()
  await page.setViewportSize({ width: 1280, height: 900 })
  await link('Sample-Notes.pdf').click()
  await dialog.getByLabel('PDF 第 1 页').waitFor()
  assert.ok((await dialog.locator('.viewerHead small').innerText()).includes(draft))
  const windowEvent = page.context().waitForEvent('page')
  await button('新窗口预览').click()
  const draftPopup = await windowEvent
  collect(draftPopup)
  await draftPopup.getByLabel('PDF 第 1 页').waitFor()
  assert.ok((await draftPopup.locator('.viewerHead small').innerText()).includes(draft))
  const draftDownload = draftPopup.waitForEvent('download')
  await draftPopup.getByRole('button', { name: '下载', exact: true }).click()
  assert.deepEqual(readFileSync(await (await draftDownload).path()), pdf)
  await draftPopup.close()
  await button('关闭预览').click()
  assert.deepEqual(
    errors.filter(
      (msg) => !msg.startsWith('Failed to load resource: the server responded with a status of 400'),
    ),
    [],
  )
  console.log('PASS scoped retry, manual choice and same-reply PDF path recovery through popup download')
  console.log(
    'PASS project-scoped file previews, offline PDF pages, detached window, original download, CSV, Markdown, DOCX, inert HTML, image, denied path',
  )
} finally {
  await browser?.close()
  if (app && app.exitCode === null) {
    const wait = once(app, 'exit')
    app.stdin.end()
    await wait
  }
  if (dirname(home) === resolve(tmpdir())) rmSync(home, { recursive: true, force: true, maxRetries: 4 })
}
