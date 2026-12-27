import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { directory } from '../backend/store.mjs'
import { handleHook } from '../backend/hook.mjs'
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
// Exercise the picker on Linux CI too. Intercept every request before the
// isolated service could open a native dialog on the machine running the test.
const realState = api.service.state.bind(api.service)
api.service.state = () => ({ ...realState(), picker: true })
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
  const pickerURL = '**/api/chooseFolder'
  await page.route(pickerURL, (route) => route.fulfill({ json: { path: project } }))
  await page.addInitScript(() => {
    if (sessionStorage.bootChecked) return
    sessionStorage.bootChecked = '1'
    const original = window.fetch
    window.fetch = (...args) => {
      if (args[0] !== '/api/state') return original(...args)
      window.fetch = original
      return Promise.reject(new TypeError('Failed to fetch'))
    }
  })
  await page.goto(api.url)
  const button = (name) => page.getByRole('button', { name, exact: true })
  const folder = page.getByLabel('协作项目目录')
  const chat = page.getByLabel('协作任务')
  const readyToSend = (name) =>
    button('发送给 ' + name)
      .and(page.locator(':enabled'))
      .waitFor()
  async function interruptPicker(whileOpen) {
    const release = Promise.withResolvers()
    await page.route(
      pickerURL,
      async (route) => {
        await release.promise
        await route.fulfill({ json: { path: home } })
      },
      { times: 1 },
    )
    const [request] = await Promise.all([page.waitForRequest(pickerURL), button('选择文件夹').click()])
    try {
      await button('取消选择').waitFor()
      await whileOpen()
      // Both an explicit cancel and changing the project should immediately
      // make the UI usable, even while the native dialog has not returned.
      await button('选择文件夹').waitFor()
    } finally {
      release.resolve()
    }
    await request.response()
    await page.evaluate(() => new Promise(requestAnimationFrame))
  }
  const shot = async (name) => {
    if (name === 'dark-1440' || name.startsWith('builder-')) {
      assert.equal(await page.locator('link[rel="icon"]').getAttribute('href'), '/mark.svg')
      const marks = await page
        .locator('.brand img, .hub img')
        .evaluateAll((imgs) =>
          imgs.map(
            (img) =>
              img.getAttribute('src') === '/mark.svg' &&
              getComputedStyle(img).filter === 'none' &&
              img.width === img.height,
          ),
        )
      assert.deepEqual(marks, [true, true])
    }
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: join(output, name + '.png'), fullPage: true })
  }
  await button('重新连接').waitFor()
  await button('建立互联').waitFor()
  await page.getByText('本机服务运行中').waitFor()
  assert.equal(await button('重新连接').count(), 0)
  await page.setViewportSize({ width: 1440, height: 900 })
  await button('切换到深色').click()
  await page.locator('.app.night').waitFor()
  await page.reload()
  await button('切换到浅色').waitFor()
  assert.ok(await button('建立互联').isDisabled())
  await button('Codex').click()
  await button('Claude Code').click()
  await page.mouse.move(1, 1)
  await page.waitForTimeout(1000)
  await shot('dark-1440')
  const checkNativeCursor = async () => {
    const box = await page.locator('.diagram').boundingBox()
    const x = box.x + box.width * 0.36
    const y = box.y + box.height * 0.43
    await page.mouse.move(x, y, { steps: 4 })
    assert.equal(await page.locator('.lens, .optics, #curvedLens').count(), 0)
    const cursor = await page.evaluate(
      ([x, y]) => getComputedStyle(document.elementFromPoint(x, y)).cursor,
      [x, y],
    )
    assert.ok(['auto', 'default'].includes(cursor))
    await button('Codex').hover()
    assert.equal(await button('Codex').evaluate((el) => getComputedStyle(el).cursor), 'pointer')
    await page.mouse.move(1, 1)
  }
  await checkNativeCursor()
  await button('切换到浅色').click()
  await page.locator('.app.day').waitFor()
  await checkNativeCursor()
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
  const roots = page.getByRole('textbox', { name: '指定目录' })
  const historyToggle = page.getByRole('switch', { name: /导入已有记忆/ })
  const autoLoad = page.getByRole('switch', { name: /自动加载上下文/ })
  assert.equal(await page.getByLabel('共享范围').inputValue(), 'custom')
  assert.equal(await historyToggle.isChecked(), false)
  assert.equal(await autoLoad.isChecked(), true)
  assert.ok(await button('建立互联').isDisabled())
  await roots.fill(project)
  await historyToggle.check()
  await button('Claude Code').click()
  assert.ok(await button('建立互联').isDisabled())
  await button('Claude Code').click()
  await button('建立互联').click()
  await page
    .getByRole('dialog')
    .getByText(/随提问发往模型服务/)
    .waitFor()
  await button('确认并保存').click()
  await button('去检查连接').click()
  await api.service.scan()
  await page.getByLabel('模拟新会话的工作目录').fill(project)
  await button('预览上下文').first().click()
  await page.getByText(/Use the Orchid adapter/).waitFor()
  await page.keyboard.press('Escape')
  assert.equal(await page.locator('.recall').count(), 0)
  handleHook(api.service.store, 'codex', {
    cwd: project,
    session_id: 'ui-recall',
    hook_event_name: 'SessionStart',
  })
  await page.locator('.recall').filter({ hasText: 'Claude Code' }).waitFor()
  assert.match(await page.locator('.recall').innerText(), /上次返回给 Codex/)
  assert.doesNotMatch(await page.locator('.recall').innerText(), /Use the Orchid adapter/)
  await button('共享记忆').click()
  await page.getByText('Use the Orchid adapter.').waitFor()
  await page.getByTitle('置顶', { exact: true }).first().click()
  await button('已置顶').click()
  await page.getByText('Use the Orchid adapter.').waitFor()
  // The UI may stage a cross-client handoff, never spend real CLI credits.
  const tasks = []
  api.service.desk.find = () => ({ command: 'simulated', args: [] })
  api.service.desk.run = (options) => {
    const task = { ...Promise.withResolvers(), ...options }
    tasks.push(task)
    return {
      done: task.promise,
      stop: () => {
        task.stopped = true
      },
    }
  }
  // Simulate an interrupted first probe, then allow a real retry.
  await page.evaluate(() => {
    const fetch = window.fetch
    window.fetch = (...args) => {
      if (args[0] === '/api/deskStatus') {
        window.fetch = fetch
        return Promise.reject(new Error('首次检测超时'))
      }
      return fetch(...args)
    }
  })
  await button('协作台').click()
  await page.getByText(/首次检测超时/).waitFor()
  await folder.fill('')
  await chat.fill('梳理项目当前进展')
  // No manual retry: the status probe must recover on its own.
  await page.getByLabel('回复方式', { exact: true }).waitFor()
  await chat.press('Enter')
  await page.getByText(/请先选择项目文件夹/).waitFor()
  assert.ok(await folder.evaluate((input) => input === document.activeElement))
  assert.equal(tasks.length, 0)
  await interruptPicker(() => button('取消选择').click())
  assert.equal(await folder.inputValue(), '')
  assert.equal(await chat.inputValue(), '梳理项目当前进展')
  await page.evaluate(() => {
    const original = window.fetch
    window.fetch = (...args) => {
      if (args[0] !== '/api/deskPreview') return original(...args)
      window.fetch = original
      return Promise.resolve(Response.json({ error: '工作区暂时不可用' }, { status: 503 }))
    }
  })
  await button('选择文件夹').click()
  await page.getByText(/工作区暂时不可用/).waitFor()
  assert.ok(await button('发送给 Codex').isDisabled())
  await readyToSend('Codex')
  assert.equal(tasks.length, 0)
  assert.equal(await folder.inputValue(), project)
  assert.equal(await chat.inputValue(), '梳理项目当前进展')
  assert.equal(await page.getByLabel('附带同组记忆').isChecked(), false)
  await page.getByLabel('附带同组记忆').check()
  await page.locator('.deskContext').waitFor()
  await page.locator('.deskContext summary').filter({ hasText: 'Claude Code' }).waitFor()
  const sessions = page.getByLabel('接续会话', { exact: true })
  await sessions.locator('option').filter({ hasText: 'Claude Code' }).first().waitFor({ state: 'attached' })
  assert.equal(await sessions.inputValue(), '')
  await sessions.selectOption({ index: 1 })
  await button('下次在原客户端接续').click()
  await button('取消指定').waitFor()
  assert.equal(tasks.length, 0)
  await page.getByLabel('附带同组记忆').uncheck()
  await button('取消指定').click()
  await button('取消指定').waitFor({ state: 'hidden' })
  await page.getByLabel('附带同组记忆').check()
  assert.equal(await sessions.inputValue(), '')
  await sessions.selectOption({ index: 1 })
  await page.setViewportSize({ width: 390, height: 850 })
  await button('下次在原客户端接续').waitFor()
  assert.ok(await page.evaluate(() => document.querySelector('main').scrollWidth <= innerWidth))
  await shot('resume-390')
  await page.setViewportSize({ width: 1350, height: 860 })
  await page.locator('.deskContext summary').filter({ hasText: 'Claude Code' }).waitFor()
  await shot('resume-1350')
  await button('发送给 Codex').click()
  await button('停止任务').waitFor()
  assert.match(tasks[0].prompt, /Use the Orchid adapter/)
  await page.locator('.taskPath').filter({ hasText: '附带记忆 · Claude Code' }).waitFor()
  assert.equal(await page.getByLabel('附带同组记忆').isChecked(), false)
  const response = [
    '已完成第一阶段的接口联调，建议**补测离线导入**。',
    '## 建议下一步',
    '1. **核对版本**  \n   对比 `_work` 目录与发布清单。\n2. 复核导入结果。',
    '- [x] 确认接口返回值\n- [ ] 测试重试流程',
    '| 场景 | 状态 |\n| --- | --- |\n| 离线导入 | 待测试 |',
    '> 先在临时目录验证。\n> 参考[操作手册](https://example.org/guide)。',
    '```js\nconst value = "<test>";\n```',
    '![示意图](https://example.org/private.png) [无效链接](javascript:alert(1)) <img src=x onerror=alert(1)>',
  ].join('\n\n')
  // A slow deskList must not be invalidated forever by the next 950 ms poll.
  const slowList = async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1200))
    await route.continue()
  }
  await page.route('**/api/deskList', slowList)
  tasks[0].resolve(response)
  const answer = page.locator('.taskAnswer')
  await answer.locator('h2').filter({ hasText: '建议下一步' }).waitFor()
  await page.unroute('**/api/deskList', slowList)
  assert.ok(await chat.isEnabled())
  assert.equal(await answer.locator('strong').count(), 2)
  assert.equal(await answer.locator('ol li').count(), 2)
  assert.equal(await answer.locator('input:checked').count(), 1)
  assert.equal(await answer.locator('tbody td').count(), 2)
  assert.equal(await answer.locator('pre code').innerText(), 'const value = "<test>";')
  assert.equal(await answer.locator('a').count(), 1)
  assert.equal(await answer.locator('blockquote a').getAttribute('href'), 'https://example.org/guide')
  assert.equal(await answer.locator('img,script,iframe').count(), 0)
  assert.doesNotMatch(await answer.innerText(), /##|\*\*|`_work`/)
  await answer.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await page.waitForTimeout(300)
  await shot('markdown-1350')
  await button('切换到深色').click()
  await page.waitForTimeout(400)
  await shot('markdown-night')
  await button('切换到浅色').click()
  await button('原文').click()
  assert.equal(await answer.locator('.answerRaw').textContent(), response)
  await button('排版').click()
  await answer.locator('h2').waitFor()
  await button('交给 Claude Code 复核').click()
  assert.equal(tasks.length, 1)
  await page.getByLabel('附带同组记忆').uncheck()
  await readyToSend('Claude Code')
  await chat.press('Control+Enter')
  await button('停止任务').waitFor()
  assert.match(tasks[1].prompt, /补测离线导入/)
  assert.doesNotMatch(tasks[1].prompt, /CoAgent:memory/)
  await button('停止任务').click()
  await button('重新编辑').waitFor()
  assert.ok(tasks[1].stopped)
  await button('重新编辑').click()
  await button('取消引用').waitFor()
  assert.equal(await page.getByLabel('附带同组记忆').isChecked(), false)
  await button('取消引用').click()
  await page.locator('main').evaluate((el) => (el.scrollTop = 0))
  for (const width of [1350, 390]) {
    await page.setViewportSize({ width, height: 880 })
    await page.waitForTimeout(450)
    await shot('desk-' + width)
    assert.ok(await page.locator('.taskAnswer').evaluate((el) => el.clientWidth > 220))
    assert.ok(await page.evaluate(() => document.querySelector('main').scrollWidth <= innerWidth))
  }
  await page.setViewportSize({ width: 1350, height: 860 })
  await button('清空记录').click()
  await page.getByRole('dialog').getByRole('button', { name: '清空记录' }).click()
  await page.getByText('试试这些问题').waitFor()
  await button('已同步问答').click()
  await page.locator('dialog .syncedAnswer strong').filter({ hasText: '补测离线导入' }).waitFor()
  await page.keyboard.press('Escape')
  await button('Agent 互联').click()
  await button('暂停').click()
  await button('恢复').click()
  // A second group must become the sidebar destination, even after visiting
  // the first group. No real agents, accounts or project files are used.
  await button('新建互联组').click()
  await button('Antigravity').click()
  await button('DSH').click()
  await page.getByLabel('共享范围').selectOption('global')
  assert.equal(await autoLoad.isChecked(), false)
  await page.getByLabel('共享范围').selectOption('custom')
  await autoLoad.check()
  await roots.fill(project)
  await button('协作台').click()
  await page
    .getByRole('dialog')
    .getByText(/Antigravity.*DeepSeek Harness/)
    .first()
    .waitFor()
  await button('保存并进入协作台').click()
  const recipientBox = page.getByLabel('协作任务')
  await page.getByLabel('协作项目目录').fill(project)
  await recipientBox.fill('@')
  const roster = page.locator('.recipients [role=option]')
  await roster.first().waitFor()
  assert.deepEqual(await roster.evaluateAll((rows) => rows.map((r) => r.getAttribute('aria-label')).sort()), [
    'Antigravity',
    'DeepSeek Harness',
  ])
  await recipientBox.fill('')
  await recipientBox.pressSequentially('@DeepSeek Harness ')
  assert.equal(await recipientBox.inputValue(), '')
  await recipientBox.fill('检查上轮测试')
  await button('发送给 DeepSeek Harness').click()
  await button('停止任务').waitFor()
  assert.equal(tasks.at(-1).agent, 'dsh')
  tasks.at(-1).resolve('**回归测试通过**。')
  await page.locator('.taskAnswer strong').filter({ hasText: '回归测试通过' }).waitFor()
  await recipientBox.fill('@agy 继续复核')
  await page.getByLabel('附带同组记忆').check()
  await button('发送给 Antigravity').click()
  await button('停止任务').waitFor()
  assert.equal(tasks.at(-1).agent, 'antigravity')
  assert.match(tasks.at(-1).prompt, /回归测试通过/)
  assert.doesNotMatch(tasks.at(-1).prompt, /补测离线导入/)
  tasks.at(-1).resolve('已复核')
  await page.locator('.taskAnswer').filter({ hasText: '已复核' }).waitFor()
  tasks.splice(2)
  await page.locator('.groupLink').filter({ hasText: '默认互联组' }).click()
  await button('协作台').click()
  await recipientBox.fill('@')
  await roster.first().waitFor()
  assert.deepEqual(await roster.evaluateAll((rows) => rows.map((r) => r.getAttribute('aria-label')).sort()), [
    'Claude Code',
    'Codex',
  ])
  await page.locator('.groupLink').filter({ hasText: '互联组 2' }).click()
  await button('解除互联').click()
  await page.getByRole('dialog').getByRole('button', { name: '解除互联' }).click()
  await page.locator('.groupLink').filter({ hasText: '互联组 2' }).waitFor({ state: 'hidden' })
  await button('解除互联').click()
  await page.getByRole('dialog').getByRole('button', { name: '解除互联' }).click()
  await button('建立互联').waitFor()
  await page.reload()
  await button('建立互联').waitFor()
  const logs = join(home, '.cursor/projects/orchid/agent-transcripts')
  await button('Codex').click()
  await button('Claude Code').click()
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
    await button('添加所选 · 1').click()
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
  await roots.fill(project)
  await historyToggle.check()
  await autoLoad.check()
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
  api.service.desk.find = (id) =>
    ['codex', 'claude', 'opencode'].includes(id) ? { command: 'simulated', args: [] } : null
  await button('进入协作台').click()
  await folder.fill(project)
  await chat.fill('@')
  await page.getByRole('option', { name: 'OpenCode', exact: true }).waitFor()
  await page.waitForTimeout(400)
  await shot('mentions-1350')
  await chat.fill('查一下目前项目的格式选择 @Open')
  await chat.press('Enter')
  await readyToSend('OpenCode')
  assert.equal(await roster.count(), 0)
  assert.equal((await chat.inputValue()).trim(), '查一下目前项目的格式选择')
  await chat.press('End')
  await chat.press('Shift+Enter')
  assert.ok((await chat.inputValue()).endsWith('\n'))
  await chat.dispatchEvent('compositionstart')
  await chat.dispatchEvent('keydown', { key: 'Enter', code: 'Enter' })
  await chat.dispatchEvent('compositionend')
  for (const flags of [{ isComposing: true }, { keyCode: 229 }, { repeat: true }]) {
    await chat.dispatchEvent('keydown', { key: 'Enter', code: 'Enter', ...flags })
    assert.ok(await button('发送给 OpenCode').isEnabled())
  }
  assert.equal(tasks.length, 2)
  await chat.press('Enter')
  await button('停止任务').waitFor()
  assert.equal(tasks.length, 3)
  assert.equal(tasks[2].agent, 'opencode')
  tasks[2].resolve('格式选定为 CSV。')
  await page.locator('.taskAnswer').filter({ hasText: '格式选定为 CSV。' }).waitFor()
  await chat.fill('@Orchid Agent 复核格式')
  await page.getByLabel('附带同组记忆').check()
  await button('转交给 Orchid Agent').click()
  await button('取消转交').waitFor()
  const recipient = api.service.store.groups()[0].members.find((id) => id.startsWith('local-'))
  const inbox = api.service.store.tool(recipient, project, 'coagent_inbox')
  assert.match(inbox.tasks[0].context, /选定为 CSV/)
  api.service.store.tool(recipient, project, 'coagent_reply', {
    id: inbox.tasks[0].id,
    text: '确认选择 CSV，保留标题行。',
  })
  await page.locator('.taskAnswer').filter({ hasText: '确认选择 CSV，保留标题行。' }).waitFor()
  await chat.fill('@cc 继续上一个任务')
  await page.getByLabel('附带同组记忆').check()
  // A quick Enter after editing with memory enabled must cover the last
  // keystroke, even when the debounced preview has not come back yet.
  await chat.press('End')
  await chat.press('!')
  await chat.press('Enter')
  await button('停止任务').waitFor()
  assert.equal(tasks.length, 4)
  assert.equal(tasks[3].agent, 'claude')
  assert.match(tasks[3].prompt, /继续上一个任务!/)
  assert.match(tasks[3].prompt, /保留标题行/)
  tasks[3].resolve('已核对标题行。')
  await page.locator('.taskAnswer').filter({ hasText: '已核对标题行。' }).waitFor()
  const channel = page.getByLabel('回复方式', { exact: true })
  await channel.selectOption('inbox')
  await chat.fill('请在客户端接收')
  await chat.press('Enter')
  await button('取消转交').waitFor()
  assert.equal(await channel.inputValue(), 'inbox')
  assert.equal(await page.getByLabel('附带同组记忆').isChecked(), false)
  assert.equal(tasks.length, 4)
  await button('取消转交').click()
  await button('取消转交').waitFor({ state: 'hidden' })
  await channel.selectOption('direct')
  await chat.fill('@unknown 不允许误发')
  await page.getByText(/该成员不在本组/).waitFor()
  assert.ok(await button('发送给 Claude Code').isDisabled())
  await chat.fill('项目草稿')
  const alternate = join(project, 'alternate')
  mkdirSync(alternate)
  await interruptPicker(() => folder.fill(alternate))
  assert.equal(await folder.inputValue(), alternate)
  assert.equal(await chat.inputValue(), '')
  await chat.fill('另一个目录的草稿')
  await folder.fill(project)
  assert.equal(await chat.inputValue(), '项目草稿')
  await folder.fill('"' + alternate + '"')
  assert.equal(await folder.inputValue(), alternate)
  assert.equal(await chat.inputValue(), '另一个目录的草稿')
  await folder.fill('')
  await chat.fill('手动输入目录前的草稿')
  const typed = join(project, 'typed')
  mkdirSync(join(typed, 'nested'), { recursive: true })
  await Promise.all([
    page.waitForResponse(
      (res) =>
        res.url().endsWith('/api/deskPreview') && res.request().postDataJSON().cwd === typed && res.ok(),
    ),
    folder.fill(typed),
  ])
  await folder.fill(join(typed, 'nested'))
  await chat.focus()
  assert.equal(await chat.inputValue(), '手动输入目录前的草稿')
  await folder.fill(project)
  assert.equal(await chat.inputValue(), '项目草稿')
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
  await button('添加 Agent').click()
  const additions = ['Qwen Code', 'Gemini CLI']
  for (const name of additions) {
    await page.getByLabel('搜索 Agent').fill(name)
    await button('添加 ' + name).click()
  }
  await button('添加所选 · 2').click()
  // Adding clients refreshes the draft asynchronously. The directory field
  // already exists behind the dialog and a premature fill can be overwritten.
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  for (const name of additions)
    await page.getByRole('checkbox', { name, exact: true, checked: true }).waitFor({ state: 'attached' })
  await roots.fill(project)
  await autoLoad.check()
  assert.equal(await roots.inputValue(), project)
  await button('建立互联').click()
  await page
    .locator('dialog .fileList')
    .getByText(/\.qwen[\\/]settings\.json/)
    .waitFor()
  const configs = ['.qwen', '.gemini'].map((dir) => join(home, dir, 'settings.json'))
  assert.ok(configs.every((path) => !existsSync(path)))
  await button('确认并保存').click()
  await button('去检查连接').waitFor()
  assert.ok(configs.every((path) => existsSync(path)))
  await page.keyboard.press('Escape')
  await button('解除互联').click()
  await page.getByRole('dialog').getByRole('button', { name: '解除互联' }).click()
  await button('建立互联').waitFor()
  assert.deepEqual(errors, [])
  console.log(
    'UI smoke passed: responsive group selection, session selection and cancellation, recall sources, history, preview, pins, pause/resume, disconnect, reload, directory, paging, custom MCP, Cursor binding and removal',
  )
} finally {
  await browser?.close()
  api.close()
  if (dirname(home) === resolve(tmpdir())) rmSync(home, { force: true, recursive: true, maxRetries: 4 })
}
