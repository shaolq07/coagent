import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { directory } from '../backend/store.mjs'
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
  page.setDefaultTimeout(12000)
  await page.goto(api.url)
  const button = (name) => page.getByRole('button', { name, exact: true })
  const shot = async (name) => {
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: join(output, name + '.png'), fullPage: true })
  }
  await button('建立互联').waitFor()
  for (const width of [1440, 768, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    await page.waitForTimeout(950)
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
  const logs = join(home, '.cursor/projects/orchid/agent-transcripts')
  mkdirSync(logs, { recursive: true })
  writeFileSync(
    join(logs, 'conversation.jsonl'),
    JSON.stringify({
      role: 'assistant',
      message: { content: [{ type: 'text', text: 'Cursor history bound' }] },
    }) + '\n',
  )
  for (const name of ['Cursor', 'OpenCode']) {
    await button('添加 Agent').click()
    await button('添加 ' + name).waitFor()
    if (name === 'Cursor') {
      await page.waitForTimeout(400)
      await shot('directory')
    }
    await page.getByLabel('搜索 Agent').fill(name)
    await button('添加 ' + name).click()
    await button(name).waitFor()
    assert.equal(await button(name).getAttribute('aria-pressed'), 'true')
  }
  assert.equal(await page.locator('.wire.selected').count(), 4)
  for (const width of [1440, 768, 360]) {
    await page.setViewportSize({ width, height: 900 })
    await page.waitForTimeout(450)
    await shot('six-' + width)
    assert.ok(
      await page.evaluate(() => {
        const boxes = [...document.querySelectorAll('.node,.hub')].map((e) => e.getBoundingClientRect())
        return (
          boxes.length === 7 &&
          boxes.every(
            (a, i) =>
              a.left >= 0 &&
              a.right <= innerWidth &&
              boxes.every(
                (b, j) =>
                  i === j || a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom,
              ),
          )
        )
      }),
    )
  }
  await button('添加 Agent').click()
  await button('自定义 MCP').click()
  await page.getByLabel('Agent 名称').fill('Orchid Agent')
  await button('添加到成员列表').click()
  await button('Orchid Agent').waitFor()
  await button('上一页成员').click()
  await button('Codex').waitFor()
  await button('下一页成员').click()
  await button('Orchid Agent').waitFor()
  await page.setViewportSize({ width: 1350, height: 910 })
  await button('建立互联').click()
  await button('确认并保存').click()
  await button('去检查连接').click()
  await button('绑定历史目录').click()
  await page.getByLabel('对应项目的绝对路径').fill(project)
  await button('保存绑定').click()
  await button('解除绑定').waitFor()
  await page.keyboard.press('Escape')
  await page.getByLabel('模拟新会话的工作目录').fill(project)
  await button('MCP 配置').last().click()
  await button('复制配置').waitFor()
  const entry = JSON.parse(await page.locator('dialog pre').innerText()).mcpServers.coagent
  assert.ok(entry.args.includes('mcp') && entry.args.some((s) => s.startsWith('local-')))
  assert.equal(entry.args.at(-1), directory(project))
  await page.keyboard.press('Escape')
  await button('共享记忆').click()
  await page.getByText('Cursor history bound').waitFor()
  await button('Agent 互联').click()
  await button('解除互联').click()
  await page.getByRole('dialog').getByRole('button', { name: '解除互联' }).click()
  await button('建立互联').waitFor()
  await button('连接检查').click()
  await button('移除成员').last().click()
  await button('确认移除').click()
  await page.getByText('已移除 Orchid Agent').waitFor()
  await page.reload()
  await button('Cursor').waitFor()
  assert.equal(await page.locator('.agent').count(), 6)
  assert.deepEqual(errors, [])
  console.log(
    'UI smoke passed: responsive group selection, history, preview, pins, pause/resume, disconnect, reload, directory, paging, custom MCP, Cursor binding and removal',
  )
} finally {
  await browser?.close()
  api.close()
  if (dirname(home) === resolve(tmpdir())) rmSync(home, { force: true, recursive: true, maxRetries: 4 })
}
