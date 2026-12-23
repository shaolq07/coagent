import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { serve } from '../backend/server.mjs'
const home = mkdtempSync(join(tmpdir(), 'coagent-ui-')),
  data = join(home, 'db')
const project = join(home, 'Team', 'Orchid')
mkdirSync(project, { recursive: true })
const source = join(home, '.claude', 'projects', 'orchid')
mkdirSync(source, { recursive: true })
writeFileSync(
  join(source, 'abc.jsonl'),
  JSON.stringify({
    type: 'assistant',
    cwd: project,
    timestamp: new Date().toISOString(),
    sessionId: 'abc',
    message: { role: 'assistant', content: 'Use the Orchid adapter.' },
  }) + '\n',
)
for (const f of ['.codex', '.gemini/antigravity/brain', '.dsh/sessions'])
  mkdirSync(join(home, f), { recursive: true })
const output = resolve('.local')
mkdirSync(output, { recursive: true })
const api = await serve(data, home)
const executablePath = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].find((p) => p && existsSync(p))
const errors = []
let browser
try {
  browser = await chromium.launch({ executablePath, headless: true })
  const page = await browser.newPage()
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  page.setDefaultTimeout(6000)
  await page.goto(api.url)
  const button = (name) => page.getByRole('button', { name, exact: true })
  const shot = async (name) => {
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: join(output, name + '.png'), fullPage: true })
  }
  await button('建立互联').waitFor()
  for (const width of [1440, 768, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    await shot('builder-' + width)
    assert.equal(
      await page.evaluate(
        () => document.querySelector('main').scrollWidth > document.querySelector('main').clientWidth + 1,
      ),
      false,
    )
  }
  await page.setViewportSize({ width: 1350, height: 860 })
  await button('Claude Code').click()
  assert.ok(await button('建立互联').isDisabled())
  await button('Claude Code').click()
  await button('建立互联').click()
  await button('确认并保存').click()
  await button('去检查连接').click()
  await api.service.scan()
  await page.getByLabel('模拟新会话的工作目录').fill(project)
  await button('预览上下文').first().click()
  await page.getByText(/Use the Orchid adapter/).waitFor()
  await page.keyboard.press('Escape')
  await button('共享记忆').click()
  await page.getByText('Use the Orchid adapter.').waitFor()
  await page.getByTitle('置顶', { exact: true }).first().click()
  await button('已置顶').click()
  await page.getByText('Use the Orchid adapter.').waitFor()
  await button('Agent 互联').click()
  await button('暂停').click()
  await button('恢复').click()
  await button('解除互联').click()
  await page.getByRole('dialog').getByRole('button', { name: '解除互联' }).click()
  await button('建立互联').waitFor()
  await page.reload()
  await button('建立互联').waitFor()
  assert.deepEqual(errors, [])
  console.log(
    'UI smoke passed: responsive group selection, history, preview, pins, pause/resume, disconnect, reload',
  )
} finally {
  await browser?.close()
  api.close()
  if (dirname(home) === resolve(tmpdir())) rmSync(home, { force: true, recursive: true, maxRetries: 4 })
}
