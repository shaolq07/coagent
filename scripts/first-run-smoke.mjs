// Windows: node scripts/first-run-smoke.mjs [--baseline | --upgrade]
// --upgrade also needs the original, unmodified v0.3.3 release ZIP.
// COAGENT_TEST_PACKAGE can point at a freshly extracted CoAgent directory.
// Only the test driver uses developer dependencies. The app runs from its copy.
import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { chromium } from 'playwright-core'

assert.equal(process.platform, 'win32', 'This acceptance test requires Windows.')
const baseline = process.argv.includes('--baseline')
const version = baseline ? '0.3.2' : JSON.parse(readFileSync('package.json', 'utf8')).version
const src = resolve(process.env.COAGENT_TEST_PACKAGE || join('release', 'v' + version, 'CoAgent'))
const edge = [
  process.env.CHROME_PATH,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
].find((p) => p && existsSync(p))
assert.ok(edge, 'Install Edge/Chrome or provide CHROME_PATH for this test.')
for (const f of ['CoAgent.exe', 'node.exe', 'dist/index.html', 'backend/main.mjs'])
  assert.ok(existsSync(join(src, f)), 'Missing ' + f)
const scratch = realpathSync(tmpdir())
const root = mkdtempSync(join(scratch, 'coagent-fresh-'))
const cwd = join(root, '免安装 测试', 'CoAgent')
const bin = join(cwd, 'node.exe')
const pathArg = (p) => p.replaceAll('\\', '/')
const create = (p) => {
  mkdirSync(p, { recursive: true })
  return p
}
const write = (p, text = '') => {
  create(dirname(p))
  writeFileSync(p, text)
}

// An allowlist avoids inheriting real provider accounts, secrets, configuration
// overrides, npm paths or developer PATH entries. No COAGENT_* overrides.
function environment(name) {
  const home = create(join(root, name))
  const win = process.env.SystemRoot
  const local = create(join(home, 'AppData/Local'))
  const temp = create(join(local, 'Temp'))
  return {
    SystemRoot: win,
    WINDIR: win,
    ComSpec: join(win, 'System32/cmd.exe'),
    PATH: [join(win, 'System32'), win].join(';'),
    USERPROFILE: home,
    HOME: home,
    HOMEDRIVE: home.slice(0, 2),
    HOMEPATH: home.slice(2),
    TEMP: temp,
    TMP: temp,
    LOCALAPPDATA: local,
    APPDATA: create(join(home, 'AppData/Roaming')),
    ProgramFiles: create(join(root, 'Program Files')),
    'ProgramFiles(x86)': create(join(root, 'Program Files (x86)')),
  }
}

async function desktop(env, run, folder = cwd) {
  const cwd = folder
  const bin = join(folder, 'node.exe')
  // Fail closed before starting the app if this OS resolves the real user's
  // profile despite the simulation.
  const probe = spawnSync(
    bin,
    ['-e', 'process.exit(require("node:os").homedir() === process.env.USERPROFILE ? 0 : 1)'],
    { env, cwd, windowsHide: true, timeout: 10000 },
  )
  assert.equal(probe.status, 0, 'Isolated Windows profile not active.')
  const proc = spawn(bin, ['--disable-warning=ExperimentalWarning', 'backend/main.mjs', 'desktop'], {
    env,
    cwd,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'ignore'],
  })
  const done = once(proc, 'exit')
  const lines = createInterface({ input: proc.stdout })
  let page
  const errors = []
  try {
    const [url] = await once(lines, 'line', { signal: AbortSignal.timeout(20000) })
    assert.ok(/^http:\/\/127\.0\.0\.1:\d+\/#token=[a-f0-9]{48}$/.test(url), 'Invalid desktop bootstrap URL.')
    const { origin, hash } = new URL(url)
    const token = hash.slice(7)
    const api = async (action, payload = {}) => {
      const response = await fetch(origin + '/api/' + action, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(15000),
      })
      assert.equal(response.status, 200, action + ' request failed')
      return response.json()
    }
    page = await browser.newPage()
    page.on('pageerror', () => errors.push('page error'))
    await page.route('**/*', (route) => {
      if (new URL(route.request().url()).origin === origin) return route.continue()
      errors.push('unexpected external request')
      return route.abort()
    })
    // Keep the private launch fragment out of Playwright navigation errors.
    await page.addInitScript(
      ({ origin, hash }) => {
        if (location.origin === origin) history.replaceState(null, '', hash)
      },
      { origin, hash },
    )
    await page.goto(origin)
    await page.getByRole('checkbox', { name: 'Codex', exact: true }).waitFor({ state: 'attached' })
    await run(api, page)
    assert.deepEqual(errors, [])
  } finally {
    const timeout = setTimeout(() => proc.kill(), 8000)
    proc.stdin.end()
    try {
      await page?.close()
      assert.equal((await done)[0], 0, 'Packaged desktop failed to exit cleanly.')
    } finally {
      clearTimeout(timeout)
    }
  }
}

const recipients = ['codex', 'claude']
const fresh = (state) => {
  assert.equal(state.groups.length, 0)
  assert.equal(state.total, 0)
  assert.ok(state.clients.every((c) => !c.active && !c.installed))
}
let browser
try {
  cpSync(src, cwd, { recursive: true })
  assert.ok(!existsSync(join(cwd, 'node_modules')))
  browser = await chromium.launch({ executablePath: edge, headless: true, env: environment('浏览器 隔离') })
  const blank = environment('全新 用户')
  await desktop(blank, async (api) => {
    const state = await api('state')
    fresh(state)
    assert.equal(state.data, join(blank.HOME, '.coagent'))
    assert.ok(existsSync(join(state.data, 'coagent.sqlite')))
    if (!baseline) assert.equal(state.encryption.protection, 'dpapi')
    const list = [...state.clients, ...(await api('catalog')).items]
    assert.equal(new Set(list.map((c) => c.id)).size, 22)
    assert.ok(list.every((c) => !c.detected))
    for (const name of ['.codex', '.claude', '.cursor', '.gemini', '.dsh'])
      assert.ok(!existsSync(join(blank.HOME, name)))
  })
  console.log(
    'PASS empty profile, Chinese and spaced paths, offline first screen, no preinstalled Node required',
  )

  if (!baseline) {
    const pair = environment('两款工具')
    write(join(pair.APPDATA, 'npm/gemini.cmd'))
    write(join(pair.LOCALAPPDATA, 'Programs/cursor/Cursor.exe'))
    await desktop(pair, async (api, page) => {
      fresh(await api('state'))
      for (const id of ['Cursor', 'Gemini CLI'])
        assert(await page.getByRole('checkbox', { name: id, exact: true }).isChecked())
      assert.equal(await page.getByRole('checkbox', { checked: true }).count(), 2)
      const button = (name) => page.getByRole('button', { name, exact: true })
      await button('取消已检测项').click()
      assert.equal(await page.getByRole('checkbox', { checked: true }).count(), 0)
      await button('选中已检测项').click()
      assert.equal(await page.getByRole('checkbox', { checked: true }).count(), 2)
      assert.equal(await page.getByLabel('共享范围').inputValue(), 'custom')
      assert(await button('建立互联').isDisabled())
      await page.getByRole('textbox', { name: '指定目录' }).fill(create(join(pair.HOME, '测试项目')))
      await button('建立互联').click()
      await button('确认并保存').waitFor()
      await page.keyboard.press('Escape')
      assert(!existsSync(join(pair.HOME, '.gemini/settings.json')))
      assert(!existsSync(join(pair.HOME, '.cursor/hooks.json')))
    })
    console.log('PASS exactly two detected clients preselected, nothing configured until confirmation')
    // Exercise the packaged browser, local server, CLI discovery and child
    // process together, with no developer PATH or real account credentials.
    const desk = environment('协作台 新用户')
    const folder = create(join(desk.HOME, '中文 项目'))
    const nested = create(join(folder, '子目录'))
    // A Windows profile may be written as an 8.3 alias in TEMP. The saved
    // workspace and the child process use the expanded filesystem path.
    const workspace = (path) => realpathSync.native(path).toLowerCase()
    const log = join(desk.HOME, 'launches.txt')
    write(join(desk.HOME, '.local/bin/claude.exe'))
    write(
      join(desk.HOME, '.npm-global/bin/node_modules/@openai/codex/bin/codex.js'),
      `const fs = require('node:fs')
       const input = fs.readFileSync(0, 'utf8')
       fs.appendFileSync(${JSON.stringify(log)}, process.cwd() + '\\n')
       if (!input.includes('核对项目')) process.exit(1)
       console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'已收到项目提问'}}))
       console.log(JSON.stringify({type:'turn.completed'}))`,
    )
    for (const first of [true, false]) {
      await desktop(desk, async (api, page) => {
        const button = (name) => page.getByRole('button', { name, exact: true })
        if (first) {
          const roots = page.getByRole('textbox', { name: '指定目录' })
          await roots.fill('"' + folder + '"')
          assert.equal(await roots.inputValue(), folder)
        }
        await button('协作台').click()
        if (first) await button('保存并进入协作台').click()
        const field = page.getByLabel('协作项目目录')
        await field.waitFor()
        assert.equal((await field.inputValue()).toLowerCase(), workspace(folder))
        if (!first) await field.fill('"' + nested + '"')
        const chat = page.getByLabel('协作任务')
        await chat.fill('@codex 核对项目')
        await button('发送给 Codex').and(page.locator(':enabled')).waitFor()
        if (first) await chat.press('Enter')
        else await button('发送给 Codex').click()
        await page.locator('.taskAnswer').filter({ hasText: '已收到项目提问' }).waitFor({ timeout: 12000 })
        const { jobs } = await api('deskList')
        assert.equal(jobs.length, 1)
        assert.equal(jobs[0].state, 'done')
        assert.equal(jobs[0].channel, 'direct')
        assert.equal(await chat.inputValue(), '')
      })
    }
    assert.deepEqual(
      readFileSync(log, 'utf8').toLowerCase().trim().split('\n'),
      [folder, nested].map(workspace),
    )
    console.log(
      'PASS packaged first launch and restart, quoted paths, Enter and click each run once in the selected workspace',
    )
  }
  const env = environment('已装 工具')
  const home = env.HOME
  const config = join(home, '.claude/settings.json')
  const hooks = join(home, '.codex/hooks.json')
  const untouched = join(home, '.cursor/hooks.json')
  const original = '{"theme":"light"}'
  const sample = '{"version":1,"hooks":{}}'
  for (const id of recipients) write(join(home, '.local/bin', id + '.exe'))
  write(join(env.LOCALAPPDATA, 'Programs/cursor/Cursor.exe'))
  write(join(env.APPDATA, 'npm/gemini.cmd'))
  const project = create(join(home, '项目 甲'))
  const checkUnselected = () => {
    assert.equal(readFileSync(untouched, 'utf8'), sample)
    assert.ok(!existsSync(join(home, '.gemini/settings.json')))
    assert.ok(!existsSync(join(home, '.config/opencode')))
  }
  await desktop(env, async (api, page) => {
    const state = await api('state')
    fresh(state)
    const detected = state.clients
      .filter((c) => c.detected)
      .map((c) => c.id)
      .sort()
    console.log('Off-PATH fixtures detected on home screen:', detected.join(', ') || 'none')
    if (!baseline) {
      assert.deepEqual(detected, ['claude', 'codex', 'cursor', 'gemini'])
      for (const id of detected) {
        const client = state.clients.find((c) => c.id === id)
        assert.equal(client.detection, id === 'cursor' ? 'desktop' : 'cli')
        await page.getByRole('checkbox', { name: client.name, exact: true }).waitFor({ state: 'attached' })
      }
    }
    assert.ok(!existsSync(config) && !existsSync(hooks) && !existsSync(untouched))
    write(config, original)
    write(untouched, sample)
    write(join(home, '.local/bin/opencode.exe'))
    await api('scan')
    if (!baseline) assert.ok((await api('state')).clients.some((c) => c.id === 'opencode' && c.detected))
    const input = {
      name: '协作组',
      members: recipients,
      scope: 'custom',
      roots: [project],
      history: false,
      live: true,
      inject: true,
    }
    const plan = await api('plan', input)
    assert.deepEqual(plan.paths.sort(), [config, hooks].sort())
    assert.equal(readFileSync(config, 'utf8'), original)
    assert.ok(!existsSync(hooks))
    checkUnselected()
    const saved = await api('save', input)
    assert.deepEqual(saved.warnings, [])
    assert.deepEqual(saved.group.members.sort(), [...recipients].sort())
    const settings = JSON.parse(readFileSync(config, 'utf8'))
    assert.equal(settings.theme, 'light')
    const handler = settings.hooks.Stop[0].hooks[0]
    assert.equal(handler.command, pathArg(bin))
    assert.deepEqual(handler.args, [
      '--disable-warning=ExperimentalWarning',
      pathArg(join(cwd, 'backend/main.mjs')),
      'hook',
      'claude',
      pathArg(join(home, '.coagent')),
      pathArg(home),
    ])
    assert.ok(readFileSync(hooks, 'utf8').includes(pathArg(bin)))
    checkUnselected()
    // Synthetic event through the exact generated launcher. No CLI or model.
    const result = spawnSync(handler.command, handler.args, {
      cwd: project,
      env,
      windowsHide: true,
      timeout: 12000,
      input: JSON.stringify({
        hook_event_name: 'Stop',
        cwd: project,
        session_id: 'fixture',
        last_assistant_message: '本机测试通过',
      }),
    })
    assert.equal(result.status, 0)
    assert.equal((await api('state')).total, 1)
    if (!baseline) {
      for (const suffix of ['', '-wal']) {
        const file = join(home, '.coagent', 'coagent.sqlite' + suffix)
        if (existsSync(file)) assert.ok(!readFileSync(file).includes(Buffer.from('本机测试通过')))
      }
    }
  })
  await desktop(env, async (api) => {
    const state = await api('state')
    assert.equal(state.groups.length, 1)
    const group = state.groups[0]
    assert.deepEqual(group.members.sort(), [...recipients].sort())
    assert.ok(recipients.every((id) => state.clients.some((c) => c.id === id && c.installed && c.active)))
    if (!baseline) assert.equal((await api('deskPreview', { agent: 'codex', cwd: project })).context, '')
    const preview = await api('deskPreview', { agent: 'codex', cwd: project, memory: true })
    assert.match(preview.context, /本机测试通过/)
    await api('remove', { id: group.id })
    fresh(await api('state'))
    assert.deepEqual(JSON.parse(readFileSync(config, 'utf8')), JSON.parse(original))
    checkUnselected()
  })
  console.log('PASS selected configuration only, packaged hook, restart, shared context, clean disconnect')
  if (!baseline && process.argv.includes('--upgrade')) {
    const zip = resolve('release', 'CoAgent-0.3.3-win-x64.zip')
    const old = create(join(root, '旧版本'))
    assert.equal(
      createHash('sha256').update(readFileSync(zip)).digest('hex'),
      '657ab1b5445098cbd86b457a4c5ebdd40da51b1e58ec8c5ca6a8f0d309457968',
    )
    execFileSync(join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-xf', zip, '-C', old], {
      windowsHide: true,
    })
    const fixture = environment('升级用户')
    const path = create(join(fixture.HOME, '升级项目'))
    const text = 'Legacy release test 确认升级后保留上下文'
    const db = join(fixture.HOME, '.coagent', 'coagent.sqlite')
    for (const id of recipients) write(join(fixture.HOME, '.local/bin', id + '.exe'))
    let group
    await desktop(
      fixture,
      async (api) => {
        fresh(await api('state'))
        group = (
          await api('save', {
            name: '升级测试组',
            members: recipients,
            scope: 'custom',
            roots: [path],
            live: true,
            history: false,
            inject: true,
          })
        ).group
        await api('note', { agent: 'claude', cwd: path, text })
        await api('pin', { id: (await api('list')).items[0].id, pinned: true })
      },
      join(old, 'CoAgent'),
    )
    assert(readFileSync(db).includes(Buffer.from(text)))
    for (let i = 0; i < 2; i++) {
      await desktop(fixture, async (api) => {
        const state = await api('state')
        assert.deepEqual(state.groups, [group])
        assert.equal(state.encryption.protection, 'dpapi')
        assert.equal(state.encryption.cleanupPending, false)
        const entries = await api('list', { query: 'Legacy', pinned: true })
        assert.equal(entries.total, 1)
        assert.equal(entries.items[0].body, text)
        const turn = { agent: 'codex', cwd: path }
        assert.equal((await api('deskPreview', turn)).context, '')
        assert.ok((await api('deskPreview', { ...turn, memory: true })).context.includes(text))
      })
      assert(!readFileSync(db).includes(Buffer.from(text)))
    }
    console.log(
      'PASS original 0.3.3 archive → encrypted upgrade → restart, preferences, pins and opt-in recall',
    )
  }
} finally {
  await browser?.close()
  const target = realpathSync(root)
  if (dirname(target) === scratch && basename(target).startsWith('coagent-fresh-')) {
    rmSync(target, { force: true, recursive: true, maxRetries: 4 })
  }
}
