import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { discover, installed } from '../backend/registry.mjs'
import { findCli } from '../backend/runner.mjs'
import { Service } from '../backend/service.mjs'

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'CoAgent 发现 '))
  const home = join(root, '新用户')
  mkdirSync(home)
  let app
  function start() {
    app?.close()
    app = new Service(join(root, 'CoAgent'), home)
    return app
  }
  t.after(() => {
    app?.close()
    assert.equal(dirname(resolve(root)), resolve(tmpdir()))
    rmSync(root, { recursive: true, force: true, maxRetries: 5 })
  })
  return { home, start, root }
}
function write(home, rel, contents = '') {
  const path = join(home, rel)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, contents)
  return path
}
const detected = (home) => Object.fromEntries([...discover(home)].filter(([, kind]) => kind))
const client = (app, id) => app.state().clients.find((c) => c.id === id)
const saved = (app) => app.store.all('SELECT id FROM clients ORDER BY id').map((c) => c.id)

test('a fresh alternate profile inherits no launchers, desktop, extensions or settings from the host', (t) => {
  const { root, home, start } = fixture(t)
  const host = join(root, '其他用户')
  write(host, 'codex.exe')
  write(host, 'Programs/cursor/Cursor.exe')
  write(host, 'openai.chatgpt-1.2.0/package.json')
  write(host, 'settings.json')
  const env = {
    PATH: host,
    LOCALAPPDATA: host,
    VSCODE_EXTENSIONS: host,
    QWEN_HOME: host,
    CODEX_HOME: host,
    OPENCODE_CONFIG_DIR: host,
  }
  const before = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]))
  try {
    Object.assign(process.env, env)
    const app = start()
    assert.deepEqual(detected(home), {})
    const { clients, groups } = app.state()
    assert.deepEqual(groups, [])
    assert.deepEqual(
      clients.map((c) => c.id),
      ['codex', 'claude', 'antigravity', 'dsh'],
    )
    assert.ok(clients.every((c) => !c.detected && !c.discovered && !c.installed && !c.active))
    assert.ok(app.api('catalog').items.every((c) => !c.detected))
    assert.deepEqual(readdirSync(home), [])
  } finally {
    for (const [k, val] of Object.entries(before)) {
      if (val === undefined) delete process.env[k]
      else process.env[k] = val
    }
  }
})

test('the active profile honors redirected folders, quoted PATH entries and per-agent settings', (t) => {
  const { home, root } = fixture(t)
  const env = {
    HOME: home,
    USERPROFILE: home,
    SystemRoot: process.env.SystemRoot,
    APPDATA: join(root, 'Roaming'),
    LOCALAPPDATA: join(root, 'Local'),
    ProgramFiles: join(root, 'Program Files'),
    VSCODE_EXTENSIONS: join(root, 'VS Code'),
    DSH_HOME: join(root, 'Harness'),
    QWEN_HOME: join(root, 'Qwen'),
    PATH: '"' + join(root, 'Program tools') + '"',
  }
  write(root, 'Program tools/codex.exe')
  write(env.APPDATA, 'npm/gemini.cmd')
  write(env.LOCALAPPDATA, 'agy/bin/agy.exe')
  write(env.ProgramFiles, 'Kiro/Kiro.exe')
  write(env.VSCODE_EXTENSIONS, 'github.copilot-2.1.0/package.json')
  write(env.DSH_HOME, 'profiles/default/config.json')
  write(env.QWEN_HOME, 'settings.json')
  const moduleUrl = new URL('../backend/registry.mjs', import.meta.url).href
  const probe = `import { discover } from ${JSON.stringify(moduleUrl)}
    import { homedir } from 'node:os'
    console.log(JSON.stringify(Object.fromEntries([...discover(homedir())].filter(([,kind])=>kind))))`
  const output = execFileSync(
    process.execPath,
    ['--disable-warning=ExperimentalWarning', '--input-type=module', '-e', probe],
    { env, windowsHide: true, encoding: 'utf8' },
  )
  assert.deepEqual(JSON.parse(output), {
    codex: 'cli',
    gemini: 'cli',
    antigravity: 'cli',
    kiro: 'desktop',
    copilot: 'extension',
    qwen: 'profile',
    dsh: 'profile',
  })
})

test('all 22 presets can be recognized and configured without executing a launcher', async (t) => {
  const { home, start, root } = fixture(t)
  const cli = {
    codex: 'AppData/Local/Programs/OpenAI/Codex/bin/codex.exe',
    claude: '.local/bin/claude.exe',
    antigravity: 'AppData/Local/agy/bin/agy.exe',
    dsh: 'AppData/Roaming/npm/node_modules/@deepseek-ai/dsh/lib/bin.js',
    opencode: '.opencode/bin/opencode',
    gemini: 'AppData/Roaming/npm/gemini.cmd',
    kiro: '.kiro/bin/kiro-cli.exe',
    qoder: 'scoop/shims/qoder.ps1',
    amp: '.amp/bin/amp',
    openhands: 'AppData/Local/Microsoft/WinGet/Links/openhands.exe',
  }
  const desktop = {
    cursor: 'cursor/Cursor.exe',
    trae: 'Trae CN/Trae CN.exe',
    devin: 'Windsurf/Windsurf.exe',
    codebuddy: 'CodeBuddy/CodeBuddy.exe',
    goose: 'goose/goose.exe',
    zed: 'Zed/bin/zed.exe',
  }
  const extension = {
    copilot: '.vscode/extensions/GitHub.copilot-chat-1.2.3-win32-x64',
    cline: '.vscode-insiders/extensions/saoudrizwan.claude-dev-2.1.0',
    jetbrains: 'AppData/Roaming/JetBrains/Idea2026.1/plugins/ml-llm',
  }
  const profile = { kimi: '.kimi-code/config.toml', qwen: '.qwen/settings.json', vibe: '.vibe/config.toml' }
  for (const path of Object.values(cli)) write(home, path, 'invalid launcher')
  for (const path of Object.values(desktop)) write(home, 'AppData/Local/Programs/' + path)
  for (const path of Object.values(extension)) mkdirSync(join(home, path), { recursive: true })
  for (const path of Object.values(profile)) write(home, path, 'unparseable')
  const expected = {}
  for (const [kind, items] of Object.entries({ cli, desktop, extension, profile }))
    for (const id of Object.keys(items)) expected[id] = kind
  assert.deepEqual(detected(home), expected)
  // Turn the last three configuration-only remnants into installations.
  for (const [id, file] of Object.entries(profile)) {
    rmSync(join(home, file))
    write(home, '.local/bin/' + id + '.exe', 'invalid launcher')
  }
  const project = join(root, 'project')
  mkdirSync(project)
  const app = start()
  const before = app.state()
  assert.equal(before.clients.length, 22)
  assert.ok(before.clients.every((c) => c.present && !c.invalid))
  const members = before.clients.map((c) => c.id)
  const { group, warnings } = await app.api('quickConnect', {
    name: '默认互联组',
    members,
    scope: 'custom',
    roots: [project],
    live: true,
    inject: true,
    history: false,
  })
  assert.deepEqual(warnings, [])
  assert.deepEqual(group.members, members)
  assert.deepEqual(
    app
      .state()
      .clients.filter((c) => !c.installed)
      .map((c) => c.name),
    [],
  )
  assert.deepEqual(app.api('remove', group).warnings, [])
})

test(
  'Windows discovery and direct replies agree on installs absent from the GUI PATH',
  { skip: process.platform !== 'win32' },
  (t) => {
    const { home } = fixture(t)
    const env = { USERPROFILE: home, PATH: '' }
    for (const [agent, rel] of [
      ['codex', 'AppData/Local/Microsoft/WinGet/Links/codex.exe'],
      ['claude', '.bun/bin/claude.exe'],
      ['qoder', 'scoop/shims/qoder.exe'],
      ['antigravity', 'AppData/Local/agy/bin/agy.exe'],
      ['kimi', '.cargo/bin/kimi.exe'],
      ['vibe', '.npm-global/bin/vibe.exe'],
    ]) {
      const command = write(home, rel)
      assert.equal(discover(home).get(agent), 'cli')
      assert.deepEqual(findCli(agent, env), { command, args: [] })
    }
    for (const [agent, rel] of [
      ['codex', '@openai/codex/bin/codex.js'],
      ['claude', '@anthropic-ai/claude-code/cli.js'],
      ['gemini', '@google/gemini-cli/dist/index.js'],
    ]) {
      const npm = join(home, agent)
      const entry = write(npm, 'AppData/Roaming/npm/node_modules/' + rel)
      assert.equal(discover(npm).get(agent), 'cli')
      assert.deepEqual(findCli(agent, { USERPROFILE: npm }), { command: process.execPath, args: [entry] })
    }
  },
)

test('ignore lookalikes and resolve competing markers in CLI, desktop, extension, profile order', (t) => {
  const { home } = fixture(t)
  write(home, '.local/bin/dsh.exe')
  write(home, 'AppData/Local/Programs/Claude/Claude.exe')
  write(home, '.vscode/extensions/github.copilot-fake-1.2.3/package.json')
  write(home, 'AppData/Roaming/JetBrains/Idea2026.1/plugins/other/plugin.xml')
  mkdirSync(join(home, '.local/bin/codex.exe'), { recursive: true })
  mkdirSync(join(home, '.qwen/settings.json'), { recursive: true })
  assert.deepEqual(detected(home), {})
  write(home, '.claude/settings.json')
  write(home, '.codex/config.toml')
  write(home, '.cursor/extensions/anthropic.claude-code-1.0.0/package.json')
  write(home, '.cursor/extensions/openai.chatgpt-1.0.0/package.json')
  assert.deepEqual(detected(home), { claude: 'extension', codex: 'extension', cursor: 'profile' })
  write(home, 'AppData/Local/Programs/Codex/Codex.exe')
  write(home, 'AppData/Local/Programs/DeepSeek Harness/DeepSeek Harness.exe')
  assert.equal(discover(home).get('codex'), 'desktop')
  assert.equal(discover(home).get('dsh'), 'desktop')
  write(home, '.local/bin/codex.cmd')
  assert.equal(discover(home).get('codex'), 'cli')
})

test('scan and plan leave candidates untouched, save promotes only selected clients and installs their hooks', (t) => {
  const { home, start } = fixture(t)
  const original = '{"version":1,"hooks":{}}'
  const untouched = write(home, '.cursor/hooks.json', original)
  const app = start()
  assert.equal(client(app, 'cursor').discovered, true)
  const launcher = write(home, 'AppData/Roaming/npm/gemini.cmd')
  assert.deepEqual(app.api('scan').added, ['gemini'])
  assert.deepEqual(app.api('scan').added, [])
  assert.ok(!installed(app.store).some((c) => ['gemini', 'cursor'].includes(c.id)))
  const group = {
    name: '互联',
    members: ['codex', 'gemini'],
    scope: 'project',
    history: false,
    inject: true,
    live: true,
  }
  const path = join(home, '.gemini/settings.json')
  assert.ok(app.api('plan', group).paths.includes(path))
  assert.equal(existsSync(path), false)
  assert.equal(existsSync(join(home, '.codex')), false)
  assert.deepEqual(saved(app), [])
  assert.ok(app.state().clients.every((c) => !c.active && !c.installed))
  assert.throws(() => app.api('save', { ...group, members: ['gemini', 'gemini'] }))
  assert.deepEqual(saved(app), [])
  app.api('save', group)
  assert.deepEqual(saved(app), ['gemini'])
  assert.equal(client(app, 'gemini').discovered, false)
  assert.equal(client(app, 'gemini').installed, true)
  assert.equal(client(app, 'cursor').active, false)
  assert.equal(readFileSync(untouched, 'utf8'), original)
  rmSync(launcher)
  const next = start()
  assert.equal(client(next, 'gemini').detection, 'profile')
  assert.equal(client(next, 'gemini').active, true)
  assert.deepEqual(saved(next), ['gemini'])
  assert.deepEqual(next.state().groups[0].members.sort(), group.members)
  assert.equal(readFileSync(untouched, 'utf8'), original)
})

test('hidden candidates stay hidden through rescans and restarts, manual re-add and batch add never duplicate them', (t) => {
  const { home, start } = fixture(t)
  write(home, '.opencode/bin/opencode.exe')
  write(home, '.qwen/settings.json', '{}')
  const first = start()
  assert.equal(client(first, 'opencode').discovered, true)
  first.api('removeClient', { id: 'opencode' })
  assert.deepEqual(first.api('scan').added, [])
  assert.equal(client(first, 'opencode'), undefined)
  const app = start()
  assert.equal(client(app, 'opencode'), undefined)
  const entry = app.api('catalog').items.find((c) => c.id === 'opencode')
  assert.equal(entry.detected, true)
  assert.equal(entry.discovered, false)
  assert.throws(() => app.api('addClients', { ids: ['opencode', 'opencode'] }))
  assert.deepEqual(saved(app), [])
  assert.equal(client(app, 'opencode'), undefined)
  app.api('addClients', { ids: ['opencode', 'qwen'] })
  assert.deepEqual(saved(app), ['opencode', 'qwen'])
  assert.throws(() => app.api('addClient', { id: 'opencode' }))
  for (const id of ['opencode', 'qwen']) {
    assert.equal(app.state().clients.filter((c) => c.id === id).length, 1)
    assert.equal(client(app, id).discovered, false)
    assert.equal(
      app.api('catalog').items.some((c) => c.id === id),
      false,
    )
  }
  app.api('removeClient', { id: 'opencode' })
  const next = start()
  assert.equal(client(next, 'opencode'), undefined)
  assert.deepEqual(saved(next), ['qwen'])
  next.api('addClient', { id: 'opencode' })
  assert.equal(client(next, 'opencode').detected, true)
  assert.equal(existsSync(join(home, '.config/opencode')), false)
})

test('failed group persistence rolls back discovered clients and leaves the original files unchanged', (t) => {
  const { home, start } = fixture(t)
  const original = '{"version":1,"hooks":{}}'
  const path = write(home, '.cursor/hooks.json', original)
  write(home, '.opencode/bin/opencode.exe')
  const app = start()
  const group = {
    name: '临时',
    members: ['opencode', 'cursor'],
    scope: 'project',
    history: false,
    inject: true,
    live: true,
  }
  t.mock.method(app.store, 'save', () => {
    assert.deepEqual(saved(app), ['cursor', 'opencode'])
    throw Error('save interrupted')
  })
  assert.throws(() => app.api('save', group), /save interrupted/)
  assert.deepEqual(saved(app), [])
  assert.deepEqual(app.state().groups, [])
  assert.equal(readFileSync(path, 'utf8'), original)
  assert.equal(existsSync(join(home, '.config/opencode/plugins/coagent.js')), false)
  for (const id of group.members) assert.equal(client(app, id).discovered, true)
})
