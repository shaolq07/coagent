import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { bridges } from '../backend/ide-bridges.mjs'
import { hookFiles } from '../backend/connectors.mjs'

// All edits here are in memory. No client files, directories or accounts are needed.
const home = resolve('isolated project', "A & B's 中文")
const cwd = join(home, 'project')
const other = join(home, 'other')
const windows = process.platform === 'win32'
const argv = (id, folder = 'tools') =>
  [
    join(home, folder, 'node'),
    '--disable-warning=ExperimentalWarning',
    join(home, folder, 'backend/main.mjs'),
    'hook',
    id,
    join(home, 'db'),
    home,
  ].map((p) => p.replaceAll('\\', '/'))
const start = { session_id: 'one', hook_event_name: 'SessionStart', cwd }
const submit = { ...start, hook_event_name: 'UserPromptSubmit', prompt: 'user text' }
const stop = { ...start, hook_event_name: 'Stop', last_assistant_message: 'visible reply' }

test('TRAE uses the single root in its official payload and ignores multi-root windows', () => {
  const event = { ...start, workspace_roots: [cwd], source: 'startup' }
  const env = { TRAE_PROJECT_DIR: cwd, CLAUDE_PROJECT_DIR: cwd }
  assert.deepEqual(bridges.trae.decode(event, env), { cwd, session: 'one', event: 'start' })
  assert.equal(bridges.trae.decode({ ...event, workspace_roots: [other] }, env), undefined)
  assert.equal(bridges.trae.decode({ ...event, workspace_roots: [cwd, other] }, env), undefined)
  assert.equal(bridges.trae.decode({ ...event, cursor_version: 'v1' }, env), undefined)
})

test('local hook commands preserve paths and UTF-8 payloads through their host shell', () => {
  // Use an inert node probe in place of the application. No caller home is opened.
  for (const id of ['trae', 'kiro', 'openhands']) {
    const args = argv(id)
    args.splice(
      0,
      3,
      process.execPath.replaceAll('\\', '/'),
      '-e',
      'console.log(JSON.stringify(process.argv.slice(1)));process.stdin.pipe(process.stdout)',
    )
    const [file] = bridges[id].files(home, args, [cwd])
    const config = JSON.parse(file.edit(null, false))
    const hook =
      id === 'trae'
        ? config.hooks.SessionStart[0].hooks[0]
        : id === 'kiro'
          ? config.hooks[0].action
          : config.session_start[0].hooks[0]
    const input = JSON.stringify({ cwd, session_id: 'test', prompt: '可见文字' })
    const options = { windowsHide: true, encoding: 'utf8', input, timeout: 30000 }
    const result = !windows
      ? spawnSync('/bin/sh', ['-c', hook.command], options)
      : id === 'openhands'
        ? spawnSync('cmd.exe', ['/d', '/s', '/c', '"' + hook.command + '"'], {
            ...options,
            windowsVerbatimArguments: true,
          })
        : spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', hook.command], options)
    assert.equal(result.status, 0, id + ': ' + (result.error || result.stderr))
    const [received, payload] = result.stdout.trim().split(/\r?\n/)
    assert.deepEqual(JSON.parse(received), args.slice(3))
    assert.equal(payload, input)
  }
})

test('IDE handlers use scoped locations and reversible, idempotent merges, preserving unrelated JSONC', () => {
  const paths = {
    trae: '.trae-cn/hooks.json',
    codebuddy: '.codebuddy/settings.json',
    devin: windows ? 'AppData/Roaming/devin/config.json' : '.config/devin/config.json',
  }
  const existing = { hooks: [{ type: 'command', command: 'echo hello' }] }
  for (const [id, relative] of Object.entries(paths)) {
    const [file] = bridges[id].files(home, argv(id), [cwd])
    assert.equal(file.path, join(home, relative))
    const raw =
      '\uFEFF{\n// preserve me\n"theme":1,"hooks":{"SessionStart":[' + JSON.stringify(existing) + ']}}\n'
    const after = file.edit(raw, false)
    assert.equal(file.edit(after, false), after)
    assert.match(after, /preserve me/)
    const result = hookFiles.parse(after.slice(1))
    assert.equal(result.theme, 1)
    assert.equal(result.hooks.SessionStart.length, 2)
    assert.equal(result.hooks.UserPromptSubmit.length, 1)
    assert.equal(!!result.hooks.Stop, id === 'trae')
    assert.equal(result.version, id === 'trae' ? 1 : undefined)
    const hook = result.hooks.UserPromptSubmit[0].hooks[0]
    assert.equal(hook.type, 'command')
    assert.ok(hook.command.includes(id))
    assert.match(hook.command, /中文/)
    if (windows && id === 'trae') assert.match(hook.command, /^& /)
    const removed = file.edit(after, true)
    assert.equal(file.edit(removed, true), removed)
    assert.match(removed, /preserve me/)
    const original = hookFiles.parse(removed.slice(1))
    assert.deepEqual(structuredClone(original.hooks.SessionStart), [existing])
    assert.equal(original.hooks.UserPromptSubmit, undefined)
    assert.equal(file.edit(null, true), null)
    assert.throws(() => file.edit('{"hooks":{"SessionStart":{}}}', false))
    assert.throws(() => file.edit('{"hooks":[]}', false))
  }
  const [trae] = bridges.trae.files(home, argv('trae'), [])
  assert.throws(() => trae.edit('{"version":2}', false))
})

test('Kiro writes a standalone V1 file per selected workspace or one global CLI file and preserves conflicts', () => {
  const b = bridges.kiro
  const [global] = b.files(home, argv('kiro'), [])
  assert.equal(b.usesRoots, true)
  assert.equal(global.path, join(home, '.kiro/hooks/coagent.json'))
  const projects = b.files(home, argv('kiro'), [cwd, other])
  assert.deepEqual(
    projects.map((p) => p.path),
    [cwd, other].map((dir) => join(dir, '.kiro/hooks/coagent.json')),
  )
  const content = global.edit(null, false)
  assert.equal(global.edit(content, false), content)
  const result = JSON.parse(content)
  assert.equal(result.version, 'v1')
  assert.deepEqual(
    result.hooks.map((h) => h.trigger),
    ['SessionStart', 'UserPromptSubmit'],
  )
  assert.ok(result.hooks.every((h) => h.action.type === 'command' && h.action.command.includes('kiro')))
  const [moved] = b.files(home, argv('kiro', 'moved'), [])
  assert.match(moved.edit(content, false), /moved/)
  for (const before of [
    '{}',
    content.replace('tools', 'modified'),
    content.replace('SessionStart', 'Other'),
  ]) {
    assert.throws(() => global.edit(before, false))
    assert.throws(() => global.edit(before, true))
  }
  assert.equal(global.edit(content, true), null)
  assert.equal(global.edit(null, true), null)
})

test('OpenHands keeps the existing spelling and wrapper, only in the selected working folders', () => {
  const b = bridges.openhands
  assert.equal(b.projectOnly, true)
  assert.deepEqual(b.files(home, argv('openhands'), []), [])
  const plans = b.files(home, argv('openhands'), [cwd, other])
  assert.deepEqual(
    plans.map((p) => p.path),
    [cwd, other].map((dir) => join(dir, '.openhands/hooks.json')),
  )
  const [file] = plans
  const standalone = JSON.parse(file.edit(null, false))
  assert.deepEqual(Object.keys(standalone).sort(), ['session_start', 'user_prompt_submit'])
  for (const wrapped of [true, false]) {
    const own = { SessionStart: [{ hooks: [{ command: 'echo existing' }] }], pre_tool_use: [] }
    const initial = wrapped ? { hooks: own } : own
    const content = file.edit(JSON.stringify(initial), false)
    assert.equal(file.edit(content, false), content)
    const config = JSON.parse(content)
    const entries = wrapped ? config.hooks : config
    assert.equal(entries.SessionStart.length, 2)
    assert.equal(entries.session_start, undefined)
    assert.deepEqual(JSON.parse(file.edit(content, true)), initial)
  }
  assert.throws(() => file.edit('{"SessionStart":[],"session_start":[]}', false))
  assert.throws(() => file.edit('{"hooks":null}', false))
})

test('IDE event decoders accept only visible, documented text and produce the host injection format', () => {
  for (const id of ['trae', 'codebuddy', 'kiro', 'devin']) {
    const b = bridges[id]
    assert.deepEqual(b.decode(start, {}), { event: 'start', session: 'one', cwd })
    assert.deepEqual(b.decode(submit, {}), { event: 'prompt', session: 'one', cwd, prompt: 'user text' })
    assert.deepEqual(
      b.decode(stop, {}),
      id === 'trae' ? { event: 'reply', session: 'one', cwd, reply: 'visible reply' } : undefined,
    )
    assert.equal(b.decode({ ...submit, prompt: { tool: 'hidden' } }, {}), undefined)
    assert.equal(b.decode({ ...submit, hook_event_name: 'PreToolUse' }, {}), undefined)
    assert.equal(b.encode('', start), undefined)
    assert.deepEqual(
      b.encode('memory', start),
      id === 'kiro'
        ? 'memory'
        : { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: 'memory' } },
    )
  }
  assert.equal(
    bridges.kiro.decode({ ...submit, prompt: undefined }, { USER_PROMPT: 'Kiro IDE' }).prompt,
    'Kiro IDE',
  )
  assert.equal(bridges.kiro.decode({ ...start, hook_event_name: 'agentSpawn' }, {}).event, 'start')
  assert.equal(bridges.devin.decode({ ...start, cwd: undefined }, { DEVIN_PROJECT_DIR: cwd }).cwd, cwd)
  const event = { session_id: 'one', event_type: 'SessionStart', working_dir: cwd }
  const b = bridges.openhands
  assert.deepEqual(b.decode(event, {}), { event: 'start', session: 'one', cwd })
  assert.deepEqual(
    b.decode({ ...event, event_type: 'UserPromptSubmit', message: 'visible', prompt: 'ignore' }, {}),
    { event: 'prompt', session: 'one', cwd, prompt: 'visible' },
  )
  assert.equal(b.decode({ ...event, event_type: 'PostToolUse' }, {}), undefined)
  assert.equal(b.decode(event, { OPENHANDS_SESSION_ID: 'other' }), undefined)
  assert.deepEqual(b.encode('memory', event), { additionalContext: 'memory' })
})

test('reject cross-host, subagent and ambiguous workspace input without guessing from the current process', () => {
  for (const [id, b] of Object.entries(bridges)) {
    const input =
      id === 'openhands' ? { session_id: 'one', event_type: 'SessionStart', working_dir: cwd } : start
    for (const props of [
      { agent_id: 'sub' },
      { session_type: 'subagent' },
      { parent_session_id: 'parent' },
      { session_id: '' },
      { workspace_roots: [cwd, other] },
      { cwd: 'relative', working_dir: 'relative' },
      { cwd: undefined, working_dir: undefined },
    ]) {
      assert.equal(b.decode({ ...input, ...props }, {}), undefined)
    }
    assert.equal(b.decode(input, { TRAE_PROJECT_DIR: other }), undefined)
    assert.equal(b.decode(input, { DEVIN_PROJECT_DIR: other }), undefined)
    assert.equal(b.decode(input, { OPENHANDS_EVENT_TYPE: 'Stop' }), undefined)
  }
})
