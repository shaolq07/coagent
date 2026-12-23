import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs, {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { parse } from 'jsonc-parser'
import { inspect, install, uninstall } from '../backend/connectors.mjs'

function fixture(t, agent, initial) {
  const home = mkdtempSync(join(tmpdir(), 'coagent-test-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const script = join(home, "用户 one's (A&B) project.mjs")
  const argv = [process.execPath, '--disable-warning=ExperimentalWarning', script, 'hook', agent, home]
  const command = argv.map((arg) => '"' + arg.replaceAll('\\', '/') + '"').join(' ')
  const args = [agent, home, command]
  const { path, installed } = inspect(...args)
  assert.equal(installed, false)
  assert.equal(existsSync(path), false)
  if (initial !== undefined) {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, initial)
  }
  const read = () => readFileSync(path, 'utf8')
  const files = () => readdirSync(dirname(path)).sort()
  return { home, script, path, read, files, args, command }
}

const hooks = ['SessionStart', 'UserPromptSubmit', 'Stop']
for (const id of ['codex', 'claude', 'antigravity', 'dsh']) {
  test(id + ' registers expected handlers without touching other clients, then uninstalls', (t) => {
    const { read, args, path, files, script, home } = fixture(t, id)
    const result = install(...args)
    assert.equal(result.path, path)
    assert.equal(result.installed, true)
    assert.equal(inspect(...args).installed, true)
    const text = read()
    const data = JSON.parse(text)
    const section = id === 'antigravity' ? data.coagent : data.hooks
    assert.deepEqual(Object.keys(section), id === 'antigravity' ? ['SessionStart', 'Stop'] : hooks)
    const handler = id === 'antigravity' ? section.Stop[0] : section.Stop[0].hooks[0]
    assert.equal(handler.type, 'command')
    assert.ok(handler.timeout > 0 && handler.timeout < 30)
    if (id === 'dsh') {
      assert.match(result.notice, /--patch/)
      const patch = readFileSync(join(dirname(path), 'coagent.patch.yml'), 'utf8')
      assert.match(patch, /@deepseek-ai\/dsh-hooks-codex/)
      assert.equal(JSON.parse(patch.split('configPath: ')[1]), path)
      assert.equal(existsSync(join(home, '.codex')), false)
    }
    const before = files()
    install(...args)
    assert.equal(read(), text)
    assert.deepEqual(files(), before)
    // Run a local fixture through the same shell contract as the client.
    writeFileSync(script, 'process.stdout.write(JSON.stringify(process.argv.slice(2)))')
    const win = process.platform === 'win32'
    if (!(win && id === 'claude' && !handler.args)) {
      const result = handler.args
        ? spawnSync(handler.command, handler.args, { encoding: 'utf8', windowsHide: true })
        : win && (id === 'codex' || id === 'dsh')
          ? spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', handler.command], {
              encoding: 'utf8',
              windowsHide: true,
            })
          : spawnSync(handler.command, { shell: true, encoding: 'utf8', windowsHide: true })
      assert.equal(result.status, 0, result.stderr)
      assert.deepEqual(JSON.parse(result.stdout), ['hook', id, home.replaceAll('\\', '/')])
    }
    assert.equal(uninstall(...args).installed, false)
    assert.equal(inspect(...args).installed, false)
    assert.deepEqual(JSON.parse(read()), {})
    assert.equal(existsSync(join(dirname(path), 'coagent.patch.yml')), false)
    const after = files()
    uninstall(...args)
    assert.deepEqual(files(), after)
  })
}

test('preserves settings, BOM, comments, existing hooks, and user edits after registration', (t) => {
  const other = { type: 'command', command: 'echo mine' }
  const original =
    '\uFEFF{\r\n  // important\r\n  "other": 12,\r\n  "hooks": {"Stop":[' +
    JSON.stringify({ hooks: [other] }) +
    '], "PreToolUse": []},\r\n}\r\n'
  const { args, read, path, files } = fixture(t, 'claude', original)
  install(...args)
  assert.ok(read().startsWith('\uFEFF'))
  assert.match(read(), /\/\/ important/)
  const backups = files().filter((name) => name.endsWith('.bak'))
  assert.equal(backups.length, 1)
  assert.equal(readFileSync(join(dirname(path), backups[0]), 'utf8'), original)
  assert.equal(parse(read().slice(1)).hooks.Stop.length, 2)
  writeFileSync(path, read().replace('"other": 12', '"other": 14'))
  uninstall(...args)
  assert.equal(read(), original.replace('"other": 12', '"other": 14'))
})

test('removes only owned commands in mixed groups and repairs a missing hook', (t) => {
  const { args, path, read } = fixture(t, 'codex')
  install(...args)
  const data = JSON.parse(read())
  const other = { type: 'command', command: 'echo mine' }
  data.hooks.Stop[0].hooks.push(other)
  delete data.hooks.SessionStart
  writeFileSync(path, JSON.stringify(data))
  assert.equal(inspect(...args).installed, false)
  install(...args)
  assert.equal(JSON.parse(read()).hooks.Stop[0].hooks.length, 2)
  uninstall(...args)
  assert.deepEqual(JSON.parse(read()), { hooks: { Stop: [{ hooks: [other] }] } })
})

test('preserves malformed or ambiguous settings without creating backup or temporary files', (t) => {
  for (const initial of [
    '',
    '{',
    'null',
    '[]',
    '{"hooks":null}',
    '{"hooks":{},"hooks":{}}',
    '{"hooks":{"Stop":"bad"}}',
    '{"hooks":{"SessionStart":[{}]}}',
  ]) {
    const { args, read, files } = fixture(t, 'claude', initial)
    assert.equal(inspect(...args).installed, false)
    assert.throws(() => install(...args))
    assert.throws(() => uninstall(...args))
    assert.equal(read(), initial)
    assert.deepEqual(files(), ['settings.json'])
  }
})

test('a hardlinked settings file cannot be replaced', (t) => {
  const { args, path, read } = fixture(t, 'claude', '{}')
  linkSync(path, path + '.link')
  assert.throws(() => install(...args), /链接/)
  assert.equal(read(), '{}')
})

test('an interrupted atomic replace preserves settings and rolls back a partial DSH setup', (t) => {
  const original = '{"keep":"original"}'
  const claude = fixture(t, 'claude', original)
  const dsh = fixture(t, 'dsh')
  const patch = join(dirname(dsh.path), 'coagent.patch.yml')
  const rename = fs.renameSync
  const blocked = t.mock.method(fs, 'renameSync', (source, dest) => {
    if (dest === claude.path || dest === patch) throw Error('simulated lock')
    return rename(source, dest)
  })
  syncBuiltinESMExports()
  try {
    assert.throws(() => install(...claude.args), /simulated lock/)
    assert.equal(claude.read(), original)
    assert.throws(() => install(...dsh.args), /simulated lock/)
    assert.equal(existsSync(dsh.path), false)
    assert.equal(existsSync(patch), false)
    assert.ok([...claude.files(), ...dsh.files()].every((name) => !name.endsWith('.tmp')))
  } finally {
    blocked.mock.restore()
    syncBuiltinESMExports()
  }
})

test('DSH never overwrites another patch or registers into the Codex hook file', (t) => {
  const { args, path } = fixture(t, 'dsh')
  const patch = join(dirname(path), 'coagent.patch.yml')
  mkdirSync(dirname(patch), { recursive: true })
  writeFileSync(patch, 'other patch')
  assert.throws(() => install(...args), /补丁/)
  assert.equal(readFileSync(patch, 'utf8'), 'other patch')
  assert.equal(existsSync(path), false)
})

test('DSH never activates unrecognized existing handlers', (t) => {
  const initial = '{"hooks":{"Stop":[{"hooks":[{"type":"command","command":"echo mine"}]}]}}'
  const { args, read, files } = fixture(t, 'dsh', initial)
  assert.throws(() => install(...args), /其他命令/)
  assert.equal(read(), initial)
  assert.deepEqual(files(), ['coagent-hooks.json'])
})

test('Claude Code settings disabling unmanaged hooks are respected', (t) => {
  const { args, read } = fixture(t, 'claude', '{"disableAllHooks":true}')
  assert.equal(inspect(...args).invalid, true)
  assert.throws(() => install(...args), /禁用/)
  assert.equal(read(), '{"disableAllHooks":true}')
})

test('Antigravity keeps unrelated registrations and refuses a conflicting name', (t) => {
  const { args, path, read } = fixture(t, 'antigravity', '{"some-plugin":{"enabled":false}}')
  install(...args)
  uninstall(...args)
  assert.equal(read(), '{"some-plugin":{"enabled":false}}')
  writeFileSync(path, '{"coagent":{"enabled":false}}')
  assert.throws(() => install(...args), /已有/)
  assert.equal(read(), '{"coagent":{"enabled":false}}')
  const other = '{"coagent":{"Stop":[{"type":"command","command":"echo mine","timeout":5}]}}'
  writeFileSync(path, other)
  assert.throws(() => uninstall(...args), /已有/)
  assert.equal(read(), other)
})

test('changing installation directories updates hooks exactly once', (t) => {
  for (const agent of ['codex', 'claude', 'antigravity', 'dsh']) {
    const { home, args, read, command } = fixture(t, agent)
    install(...args)
    const moved = command.replace('project.mjs', 'relocated.mjs')
    assert.equal(inspect(agent, home, moved).installed, false)
    install(agent, home, moved)
    assert.equal(inspect(agent, home, moved).installed, true)
    assert.doesNotMatch(read(), /project\.mjs/)
    assert.equal(read().match(/relocated\.mjs/g).length, agent === 'antigravity' ? 2 : 3)
    uninstall(agent, home, moved)
    assert.deepEqual(JSON.parse(read()), {})
  }
})

test('custom agent configuration directories apply only to the production home', (t) => {
  const { home } = fixture(t, 'codex')
  const isolated = join(home, 'fixture')
  const env = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    CODEX_HOME: join(home, 'custom-codex'),
    CLAUDE_CONFIG_DIR: join(home, 'custom-claude'),
    DSH_HOME: join(home, 'custom-dsh'),
  }
  const script = [
    "import { homedir } from 'node:os'",
    'import { inspect } from ' + JSON.stringify(new URL('../backend/connectors.mjs', import.meta.url).href),
    'if (homedir() !== process.env.HOME) throw Error("Test home isolation failed")',
    "const files = ['codex', 'claude', 'dsh'].map(id => inspect(id, homedir(), 'command').path)",
    'files.push(inspect("codex",' + JSON.stringify(isolated) + ', "command").path)',
    'console.log(JSON.stringify(files))',
  ].join('\n')
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: home,
    env,
    encoding: 'utf8',
    windowsHide: true,
  })
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(JSON.parse(result.stdout), [
    join(env.CODEX_HOME, 'hooks.json'),
    join(env.CLAUDE_CONFIG_DIR, 'settings.json'),
    join(env.DSH_HOME, 'coagent-hooks.json'),
    join(isolated, '.codex', 'hooks.json'),
  ])
  assert.deepEqual(readdirSync(home), [])
})

test('unknown agents and invalid commands never create configuration', (t) => {
  const { home } = fixture(t, 'codex')
  assert.throws(() => install('other', home, 'command'))
  assert.throws(() => install('codex', home, 'broken\ncommand'))
  uninstall('codex', home, 'command')
  assert.deepEqual(readdirSync(home), [])
})
