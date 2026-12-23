import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { parse as parseToml } from 'smol-toml'
import { bridges } from '../backend/cli-bridges.mjs'
import { hookFiles } from '../backend/connectors.mjs'

const windows = process.platform === 'win32'
const home = resolve("测试 user's home")
function plan(id, dir = home, exe = process.execPath) {
  const argv = [
    exe,
    '--disable-warning=ExperimentalWarning',
    join(dir, 'main.mjs'),
    'hook',
    id,
    join(dir, 'db'),
    dir,
  ]
  const files = bridges[id].files(dir, argv, [])
  assert.equal(files.length, 1)
  return { ...files[0], argv }
}

const locations = {
  qwen: '.qwen/settings.json',
  qoder: '.qoder/settings.json',
  gemini: '.gemini/settings.json',
  vibe: '.vibe/hooks.toml',
  kimi: '.kimi-code/config.toml',
  copilot: '.copilot/hooks/coagent.json',
}

test('each CLI plans user hooks only in the supplied home and survives repeated enable/disable', () => {
  for (const [id, relative] of Object.entries(locations)) {
    const { path, edit } = plan(id)
    assert.equal(path, join(home, relative))
    assert.equal(edit(null, true), null)
    const first = edit(null, false)
    assert.equal(edit(first, false), first, id)
    assert.ok(first.includes(id))
    const updated = plan(id, home, join(home, 'new node.exe')).edit(first, false)
    assert.ok(updated.includes('new node.exe'), id)
    const cleared = edit(updated, true)
    assert.ok(cleared === null || Object.keys(JSON.parse(cleared)).length === 0)
    assert.equal(edit(cleared, true), cleared)
  }
})

test('Gemini, Qwen and Qoder merge JSONC, preserving unrelated settings, comments and hook handlers', () => {
  const owner = { type: 'command', command: 'notify-user' }
  const original =
    '\uFEFF{\n // keeper\n "enabled":true, "hooks":{"SessionStart":[{"hooks":[' +
    JSON.stringify(owner) +
    ']}]},\n}'
  for (const id of ['qwen', 'qoder', 'gemini']) {
    const { edit, argv } = plan(id)
    const installed = edit(original, false)
    const config = hookFiles.parse(installed.slice(1))
    const hooks = config.hooks
    assert.equal(config.enabled, true)
    assert.deepEqual({ ...hooks.SessionStart[0].hooks[0] }, owner)
    assert.equal(hooks.SessionStart.length, 2)
    assert.equal(Object.keys(hooks).length, 3)
    const handler = hooks.SessionStart[1].hooks[0]
    if (id === 'gemini') {
      assert.match(handler.command, /gemini/)
      assert.equal(handler.timeout, 12000)
    } else assert.deepEqual([handler.command, ...handler.args], argv)
    assert.equal(edit(installed, false), installed)
    const cleared = edit(installed, true)
    assert.match(cleared, /^\uFEFF.*\n.*keeper/)
    assert.deepEqual(hookFiles.parse(cleared.slice(1)), hookFiles.parse(original.slice(1)))
    assert.throws(() => edit('{"hooks":false}', false))
    assert.throws(() => edit('{"hooks":{"SessionStart":[null]}}', false))
    assert.throws(() => edit('{"hooks":{},"hooks":{}}', false))
  }
})

test('Kimi and Vibe extend TOML without reformatting, and refuse changed or conflicting blocks', () => {
  for (const id of ['kimi', 'vibe']) {
    const { edit } = plan(id)
    const before =
      '# 保留配置\r\n[[hooks]]\r\n' +
      (id === 'vibe' ? 'name = "notify"\r\ntype = "notification"' : 'event = "Notification"') +
      '\r\ncommand = "notify me"\r\n# keep'
    const configured = edit(before, false)
    assert.ok(configured.startsWith(before))
    const { hooks } = parseToml(configured)
    assert.equal(hooks.length, 4)
    assert.equal(hooks[0].command, 'notify me')
    assert.equal(hooks[1][id === 'vibe' ? 'type' : 'event'], id === 'vibe' ? 'session_start' : 'SessionStart')
    if (id === 'vibe') {
      assert.equal(hooks[2].match, 'main')
      assert.throws(() => edit(before.replace('"notify"', '"coagent-pre_agent"'), false))
    }
    assert.equal(edit(configured, false), configured)
    assert.equal(edit(configured, true), before)
    const untouched = '\n# new key\n[another]\nvalue=42\n'
    assert.equal(edit(configured + untouched, true), before + untouched)
    const modified = configured.replace('timeout = 12', 'timeout = 16')
    assert.throws(() => edit(modified, false))
    assert.throws(() => edit(modified, true))
    assert.throws(() => edit(configured + 'unknown=1\n', true))
    assert.throws(() => edit('broken = [', false))
  }
})

test('TOML array forms stay inline when the client already saved hooks as a list', () => {
  for (const id of ['kimi', 'vibe']) {
    const { edit } = plan(id)
    for (const original of [
      'hooks = []\n',
      'hooks=[{ command = "echo ok" }] # keep\n[settings]\nname = "fixture"\n',
    ]) {
      const inserted = edit(original, false)
      assert.equal(parseToml(inserted).hooks.length, parseToml(original).hooks.length + 3)
      assert.equal(edit(inserted, false), inserted)
      assert.equal(edit(inserted, true), original)
    }
  }
})

test('Copilot commands are flat arrays with explicit event suffixes and never replace an unrelated file', () => {
  const { edit } = plan('copilot')
  const original = edit(null, false)
  const { version, hooks } = JSON.parse(original)
  assert.equal(version, 1)
  assert.deepEqual(Object.keys(hooks), ['sessionStart', 'userPromptSubmitted'])
  for (const [event, [entry]] of Object.entries(hooks)) {
    assert.equal(entry.type, 'command')
    assert.ok(entry[windows ? 'powershell' : 'bash'].endsWith("'" + event + "'"))
  }
  assert.throws(() => edit('{"hooks":{}}', false))
  assert.throws(() => edit(original.replace('timeoutSec": 12', 'timeoutSec": 20'), true))
  assert.equal(edit(original, true), null)
})

const root = { cwd: home, session_id: 'session' }
const context = '同组的最新决定'
test('the six adapters translate root events and return exactly the context field understood by each host', () => {
  for (const [id, bridge] of Object.entries(bridges)) {
    const cop = id === 'copilot',
      vibe = id === 'vibe',
      gem = id === 'gemini'
    const start = cop ? 'sessionStart' : vibe ? 'session_start' : 'SessionStart'
    const prompt = cop ? 'userPromptSubmitted' : vibe ? 'pre_agent' : gem ? 'BeforeAgent' : 'UserPromptSubmit'
    const stop = vibe ? 'post_agent' : gem ? 'AfterAgent' : 'Stop'
    const input = cop
      ? { sessionId: 'session', cwd: home, source: 'startup' }
      : { ...root, hook_event_name: start }
    if (id === 'qwen') input.agent_type = 'default'
    assert.deepEqual(bridge.decode(input, {}, start), { cwd: home, session: 'session', event: 'start' })
    const output = bridge.encode(context, input)
    if (vibe) assert.deepEqual(output, { hook_specific_output: { additional_context: context } })
    else if (cop) assert.deepEqual(output, { additionalContext: context })
    else if (id === 'kimi') assert.deepEqual(output, { hookSpecificOutput: { additionalContext: context } })
    else
      assert.deepEqual(output, { hookSpecificOutput: { hookEventName: start, additionalContext: context } })
    assert.equal(bridge.encode('', input), undefined)
    const user = cop ? { sessionId: 'session', cwd: home } : { ...root, hook_event_name: prompt }
    if (vibe) user.agent_name = 'main'
    user.prompt = 'visible question'
    user.attachments = ['private']
    user.thinking = 'internal'
    assert.deepEqual(bridge.decode(user, {}, prompt), {
      cwd: home,
      session: 'session',
      event: 'prompt',
      prompt: user.prompt,
    })
    if (cop) {
      assert.equal(bridge.promptContext, false)
      assert.equal(bridge.encode(context, user), undefined)
      assert.equal(bridge.decode(user, {}, 'agentStop'), undefined)
      continue
    }
    assert.ok(bridge.encode(context, user))
    const answer = { ...root, hook_event_name: stop }
    if (vibe) answer.agent_name = 'main'
    if (id === 'kimi') answer.agent_id = 'main'
    assert.equal(bridge.decode(answer), undefined)
    answer[gem ? 'prompt_response' : vibe || id === 'kimi' ? 'response_text' : 'last_assistant_message'] =
      'final reply'
    assert.deepEqual(bridge.decode(answer), {
      cwd: home,
      session: 'session',
      event: 'reply',
      reply: 'final reply',
    })
    assert.equal(bridge.encode(context, answer), undefined)
  }
})

test('CLI bridges reject missing scope, child sessions, ambiguous folders and unrelated events', () => {
  for (const [id, bridge] of Object.entries(bridges)) {
    const sample =
      id === 'copilot'
        ? { cwd: home, sessionId: 'session' }
        : { ...root, hook_event_name: id === 'vibe' ? 'session_start' : 'SessionStart' }
    for (const changed of [
      { cwd: 'relative' },
      { cwd: '' },
      { sessionId: '', session_id: '' },
      { agent_id: 'child' },
      { agentId: 'child' },
      { workspace_dirs: [home, join(home, 'other')] },
      { parent_session_id: 'parent' },
    ])
      assert.equal(bridge.decode({ ...sample, ...changed }, {}, 'sessionStart'), undefined, id)
    assert.equal(bridge.decode({ ...sample, hook_event_name: 'ToolResult' }, {}, 'toolResult'), undefined)
    assert.equal(bridge.decode(undefined), undefined)
  }
  assert.equal(
    bridges.vibe.decode({ ...root, agent_name: 'reviewer', hook_event_name: 'pre_agent', prompt: 'private' }),
    undefined,
  )
  assert.equal(
    bridges.kimi.decode({ ...root, hook_event_name: 'SessionStart', client_type: 'web' }),
    undefined,
  )
})

test('generated shell commands pass UTF-8 stdin to the right executable in a path with a space and apostrophe', (t) => {
  const base = resolve(tmpdir())
  const fixture = mkdtempSync(join(base, "cli-测试 user'-"))
  t.after(() => {
    if (dirname(fixture) === base) rmSync(fixture, { recursive: true, force: true, maxRetries: 4 })
  })
  writeFileSync(
    join(fixture, 'main.mjs'),
    "import {readFileSync} from 'node:fs';process.stdout.write(JSON.stringify([process.argv.slice(2),JSON.parse(readFileSync(0,'utf8'))]))",
  )
  for (const id of ['gemini', 'copilot', 'kimi', 'vibe']) {
    const { edit, argv } = plan(id, fixture)
    const file = edit(null, false)
    const command =
      id === 'copilot'
        ? JSON.parse(file).hooks.sessionStart[0][windows ? 'powershell' : 'bash']
        : id === 'gemini'
          ? JSON.parse(file).hooks.SessionStart[0].hooks[0].command
          : parseToml(file).hooks[0].command
    const expected = argv
      .slice(3)
      .map((s) => (windows && (id === 'kimi' || id === 'vibe') ? s.replaceAll('\\', '/') : s))
    if (id === 'copilot') expected.push('sessionStart')
    const input = { prompt: '你好' },
      options = {
        input: JSON.stringify(input),
        encoding: 'utf8',
        timeout: 18000,
        cwd: fixture,
        windowsHide: true,
      }
    const result = windows
      ? spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], options)
      : spawnSync('sh', ['-c', command], options)
    assert.equal(result.status, 0, id + ': ' + result.stderr)
    assert.deepEqual(JSON.parse(result.stdout), [expected, input])
  }
})
