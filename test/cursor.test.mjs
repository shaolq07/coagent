import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { parse } from 'jsonc-parser'
import { cursorConfig, cursorHook } from '../backend/cursor.mjs'
import { Store, groupConfig, directory, scope } from '../backend/store.mjs'
import { bindCursor, cursorBuckets, cursorHistory } from '../backend/cursor-history.mjs'

function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'coagent-cursor-'))
  const project = join(home, "A & B's 项目")
  const data = join(home, "测试 data's")
  const dir = join(home, '.cursor')
  const path = join(dir, 'hooks.json')
  const entry = fileURLToPath(new URL('../backend/main.mjs', import.meta.url))
  const command = [
    process.execPath,
    '--disable-warning=ExperimentalWarning',
    entry,
    'hook',
    'cursor',
    data,
    home,
  ]
    .map((s) => '"' + s.replaceAll('\\', '/') + '"')
    .join(' ')
  const config = (action, cmd = command) => cursorConfig(action, home, cmd)
  const read = () => readFileSync(path, 'utf8')
  mkdirSync(project)
  const store = new Store(data)
  t.after(() => {
    store.close()
    rmSync(home, { recursive: true, force: true, maxRetries: 3 })
  })
  const group = groupConfig(
    {
      name: 'fixture',
      members: ['codex', 'cursor'],
      scope: 'custom',
      roots: [project],
      live: true,
      inject: true,
    },
    [],
  )
  const payload = { conversation_id: 'cursor-1', generation_id: 'turn-1', workspace_roots: [project] }
  return { home, project, dir, path, command, config, read, store, group, payload }
}

test('Cursor merges v1 handlers, retains comments and user edits and uninstalls only owned commands', (t) => {
  const { config, command, dir, read, path } = fixture(t)
  assert.equal(config('inspect').installed, false)
  assert.equal(existsSync(dir), false)
  mkdirSync(dir)
  const original =
    '\uFEFF{\n// user preferences\n"version":1,"hooks":{"sessionStart":[{"command":"echo mine"}],"stop":[]}}\n'
  writeFileSync(path, original)
  assert.equal(config('install').installed, true)
  const installed = read()
  assert.equal(parse(installed.slice(1)).hooks.sessionStart.length, 2)
  assert.match(installed, /user preferences/)
  const backups = readdirSync(dir).filter((name) => name.endsWith('.bak'))
  assert.equal(backups.length, 1)
  assert.equal(readFileSync(join(dir, backups[0]), 'utf8'), original)
  assert.equal(config('inspect').installed, true)
  config('install')
  assert.equal(read(), installed)
  assert.equal(readdirSync(dir).length, 2)
  const moved = command.replace('main.mjs', 'new.mjs')
  assert.equal(config('inspect', moved).installed, false)
  config('install', moved)
  assert.equal(read().match(/new\.mjs/g).length, 3)
  assert.doesNotMatch(read(), /main\.mjs/)
  writeFileSync(path, read().replace('echo mine', 'echo updated'))
  assert.equal(config('remove', moved).installed, false)
  assert.equal(read(), original.replace('echo mine', 'echo updated'))
  assert.equal(config('inspect', moved).installed, false)
  config('remove', moved)
  assert.equal(read(), original.replace('echo mine', 'echo updated'))
})

test('Cursor refuses ambiguous or disabled configuration and never writes on inspection', (t) => {
  const { dir, path, config, read } = fixture(t)
  config('remove')
  assert.equal(existsSync(dir), false)
  mkdirSync(dir)
  for (const initial of [
    'null',
    '{',
    '{"version":2}',
    '{"version":1,"version":1}',
    '{"hooks":[]}',
    '{"hooks":{"beforeSubmitPrompt":"unexpected"}}',
    '{"hooks":{"sessionStart":[{}]}}',
    '{"disabled":true}',
  ]) {
    writeFileSync(path, initial)
    assert.equal(config('inspect').invalid, true)
    assert.throws(() => config('install'))
    assert.equal(read(), initial)
  }
  writeFileSync(path, '{}')
  assert.throws(() => config('install', 'not a quoted command'))
  assert.deepEqual(readdirSync(dir), ['hooks.json'])
})

test('Cursor uses only authorized single-root projects and never saves internal events', (t) => {
  const { project, store, group, payload, home } = fixture(t)
  const submit = (extra = {}) =>
    cursorHook(store, 'cursor', {
      ...payload,
      hook_event_name: 'beforeSubmitPrompt',
      prompt: 'out of scope',
      ...extra,
    })
  assert.deepEqual(submit(), { continue: true })
  store.save(group)
  for (const invalid of [
    { workspace_roots: [home] },
    { workspace_roots: [project, home] },
    { workspace_roots: [], cwd: project },
    { conversation_id: '' },
    { workspace_roots: ['relative'] },
    { subagent_id: 'child' },
    { parent_conversation_id: 'parent' },
    { is_background_agent: true },
  ]) {
    assert.deepEqual(submit(invalid), { continue: true })
  }
  assert.equal(submit({ hook_event_name: 'afterAgentThought', text: 'internal' }), undefined)
  assert.equal(submit({ hook_event_name: 'stop', status: 'error' }), undefined)
  assert.equal(submit({ hook_event_name: 'postToolUse', tool_output: 'internal' }), undefined)
  store.save({ ...group, paused: true })
  assert.deepEqual(submit(), { continue: true })
  assert.equal(store.list().total, 0)
  assert.deepEqual(store.all('SELECT agent FROM contact'), [])
})

test('Cursor startup and visible turns obey independent injection and recording preferences', (t) => {
  const { project, store, group, payload } = fixture(t)
  const start = { ...payload, hook_event_name: 'sessionStart', session_id: 'cursor-1' }
  const submit = { ...payload, hook_event_name: 'beforeSubmitPrompt', prompt: 'hello' }
  store.save(group)
  store.record(group, { agent: 'codex', cwd: project, at: Date.now(), role: 'assistant', text: 'context' })
  store.save({ ...group, live: false })
  assert.match(cursorHook(store, 'cursor', start).additional_context, /context/)
  assert.deepEqual(cursorHook(store, 'cursor', submit), { continue: true })
  assert.equal(store.list({ agent: 'cursor' }).total, 0)
  store.save({ ...group, inject: false })
  assert.deepEqual(cursorHook(store, 'cursor', start), {})
  cursorHook(store, 'cursor', submit)
  assert.equal(store.list({ agent: 'cursor' }).total, 1)
})

test('installed Cursor commands send and receive UTF-8 JSON via the actual hook entry point', (t) => {
  const { home, project, store, group, config, dir, read, payload } = fixture(t)
  config('install')
  const { version, hooks } = JSON.parse(read())
  assert.equal(version, 1)
  assert.deepEqual(Object.keys(hooks), ['sessionStart', 'beforeSubmitPrompt', 'afterAgentResponse'])
  store.save(group)
  store.record(group, {
    agent: 'codex',
    session: 'peer',
    cwd: project,
    role: 'assistant',
    at: Date.now(),
    text: '接手中文项目',
  })
  const invoke = (name, fields) => {
    const options = {
      cwd: dir,
      encoding: 'utf8',
      timeout: 15000,
      windowsHide: true,
      env: {
        HOME: home,
        USERPROFILE: home,
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        PATHEXT: process.env.PATHEXT,
        COMSPEC: process.env.COMSPEC,
        TEMP: home,
        TMP: home,
        CURSOR_VERSION: 'fixture',
        CURSOR_PROJECT_DIR: project,
      },
      input: JSON.stringify({ ...payload, hook_event_name: name, ...fields }),
    }
    const command = hooks[name][0].command
    const result =
      process.platform === 'win32'
        ? spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], options)
        : spawnSync('/bin/sh', ['-c', command], options)
    assert.equal(result.status, 0, result.stderr)
    assert.ok(result.stdout, result.stderr || 'No Cursor hook output for ' + name)
    return JSON.parse(result.stdout)
  }
  const initial = invoke('sessionStart', { session_id: 'cursor-1' })
  assert.deepEqual(Object.keys(initial), ['additional_context'])
  assert.match(initial.additional_context, /接手中文项目/)
  assert.deepEqual(
    invoke('beforeSubmitPrompt', {
      prompt: '继续处理',
      user_email: 'unused@example.test',
      attachments: [{ file_path: 'private-file' }],
    }),
    { continue: true },
  )
  assert.deepEqual(invoke('afterAgentResponse', { text: '已经完成' }), {})
  const context = store.context('codex', project, 'new')
  assert.match(context, /继续处理/)
  assert.match(context, /已经完成/)
  assert.doesNotMatch(context, /private-file|unused@example/)
  assert.equal(store.list({ agent: 'cursor' }).total, 2)
  config('remove')
  assert.deepEqual(JSON.parse(read()).hooks, {})
})

function transcripts(t) {
  const { store, group, home, project, dir } = fixture(t)
  const history = groupConfig({ ...group, id: undefined, history: true }, [])
  const bucket = 'drive-my-real-project'
  const logs = join(dir, 'projects', bucket, 'agent-transcripts')
  const other = join(dir, 'projects', 'never-bound', 'agent-transcripts')
  mkdirSync(join(logs, 'session'), { recursive: true })
  mkdirSync(other, { recursive: true })
  const bind = (cwd, key = bucket) => store.tx(() => bindCursor(store, home, { bucket: key, cwd }))
  const list = () => cursorBuckets(store, home).items
  const scan = async (cursors = new Map(), g = history) => {
    const rows = []
    const options = { cursors, filterCwd: (cwd) => !!scope(g, cwd), onIssue: (reason) => assert.fail(reason) }
    for await (const item of cursorHistory(store, g, home, options)) {
      rows.push(item)
      store.record(g, item, 'history')
    }
    return rows
  }
  return { store, project, home, logs, other, history, bucket, list, bind, scan }
}

function transcript(role, text, extra = {}, blocks = []) {
  return JSON.stringify({
    role,
    timestamp: new Date(Date.now() - 10_000).toISOString(),
    ...extra,
    message: { content: [{ type: 'text', text }, ...blocks] },
  })
}

test('Cursor history requires explicit bucket binding, an authorized project and history consent', async (t) => {
  const { store, project, home, logs, other, history, bucket, list, bind, scan } = transcripts(t)
  writeFileSync(join(logs, 'a.jsonl'), transcript('assistant', 'bound'))
  writeFileSync(join(other, 'b.jsonl'), transcript('assistant', 'never authorized'))
  assert.throws(list)
  store.save({ ...history, history: false })
  assert.throws(() => bind(project))
  store.save(history)
  assert.deepEqual(
    list()
      .map((i) => i.bucket)
      .sort(),
    [bucket, 'never-bound'],
  )
  assert.deepEqual(await scan(), [])
  assert.throws(() => bind(project, '../never-bound'))
  assert.throws(() => bind(home))
  assert.throws(() => bind(join(project, 'missing')))
  bind(project)
  assert.equal(list().find((i) => i.bucket === bucket).cwd, directory(project))
  assert.deepEqual(await scan(new Map(), { ...history, roots: [] }), [])
  assert.deepEqual(await scan(new Map(), { ...history, history: false }), [])
  const cursors = new Map()
  assert.deepEqual(
    (await scan(cursors)).map((row) => row.text),
    ['bound'],
  )
  assert.deepEqual(await scan(cursors), [])
  assert.equal(store.list().total, 1)
  store.record(history, {
    agent: 'cursor',
    session: 'live',
    cwd: project,
    at: Date.now(),
    role: 'assistant',
    text: 'live fixture',
  })
  bind('')
  assert.equal(list().find((i) => i.bucket === bucket).cwd, '')
  assert.deepEqual(await scan(), [])
  assert.deepEqual(
    store.list().items.map((row) => row.body),
    ['live fixture'],
  )
})

test('Cursor imports visible questions and answers only, skips tool data and respects forgotten entries', async (t) => {
  const { store, project, home, logs, history, bind, scan } = transcripts(t)
  store.save(history)
  bind(project)
  const file = join(logs, 'session', 'session.jsonl')
  writeFileSync(
    file,
    [
      '{malformed',
      transcript('user', 'automatic prompt without a user_query'),
      transcript('user', 'system metadata <user_query>用户问题</user_query> other metadata'),
      transcript('assistant', '可见回答', {}, [
        { type: 'thinking', text: 'private reasoning' },
        { type: 'tool_use', text: 'tool command', input: { command: 'private' } },
        { type: 'tool_result', text: 'tool return' },
      ]),
      transcript('assistant', '<tool_result>raw output</tool_result>'),
      transcript('assistant', 'internal event', { isMeta: true }),
      transcript('assistant', 'sidechain', { isSidechain: true }),
      transcript('tool', 'hidden execution'),
      transcript('system', 'system instructions'),
    ].join('\n'),
  )
  const outside = join(home, 'unrelated.jsonl')
  writeFileSync(outside, transcript('assistant', 'private linked transcript'))
  linkSync(outside, join(logs, 'linked.jsonl'))
  const rows = await scan()
  assert.deepEqual(
    rows.map((r) => [r.session, r.role, r.text]),
    [
      ['session', 'user', '用户问题'],
      ['session', 'assistant', '可见回答'],
    ],
  )
  const question = store.list({ query: '用户问题' }).items[0]
  store.forget(question.id)
  bind('')
  bind(project)
  await scan()
  assert.deepEqual(
    store.list().items.map((row) => row.body),
    ['可见回答'],
  )
  store.remove(history)
  assert.deepEqual(store.all('SELECT * FROM cursor_paths'), [])
})

test('changing one Cursor binding preserves pins from other sources and disabling history revokes both', async (t) => {
  const { store, project, logs, other, history, bind, scan, list } = transcripts(t)
  store.save(history)
  bind(project)
  writeFileSync(join(logs, 'first.jsonl'), transcript('assistant', 'first'))
  writeFileSync(join(other, 'second.jsonl'), transcript('assistant', 'second'))
  await scan()
  const { id } = store.list().items[0]
  store.run('UPDATE memory SET pinned=1 WHERE id=?', id)
  bind(project, 'never-bound')
  await scan()
  assert.equal(store.list().total, 2)
  bind('', 'never-bound')
  const result = store.list()
  assert.equal(result.total, 1)
  assert.equal(result.items[0].id, id)
  assert.equal(result.items[0].pinned, 1)
  assert.equal(store.all('SELECT * FROM cursor_records').length, 1)
  store.save({ ...history, history: false })
  assert.equal(store.list().total, 0)
  assert.equal(store.all('SELECT * FROM cursor_records').length, 0)
  store.save(history)
  assert.ok(list().every((item) => !item.cwd))
  assert.deepEqual(await scan(), [])
})
