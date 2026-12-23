import assert from 'node:assert/strict'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { openCodeConfig, openCodeHistory, openCodeRoots } from '../backend/opencode.mjs'

function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), "coagent OpenCode 用户's (A&B)-"))
  t.after(() => {
    assert.equal(dirname(realpathSync(home)), realpathSync(tmpdir()))
    rmSync(home, { recursive: true, force: true, maxRetries: 4 })
  })
  const program = join(home, 'launcher.mjs')
  const log = join(home, 'events.jsonl')
  writeFileSync(
    program,
    [
      "import {appendFileSync} from 'node:fs'",
      "let raw=''; for await(const chunk of process.stdin) raw+=chunk",
      'const data=JSON.parse(raw)',
      "appendFileSync(process.argv[4],JSON.stringify(data)+'\\n')",
      "process.stdout.write(JSON.stringify({hookSpecificOutput:{additionalContext:'shared '+data.session_id}}))",
    ].join('\n'),
  )
  const args = [
    process.execPath,
    '--disable-warning=ExperimentalWarning',
    program,
    'hook',
    'opencode',
    log,
    home,
  ]
  const command = args.map((value) => JSON.stringify(value.replaceAll('\\', '/'))).join(' ')
  const config = (action) => openCodeConfig(action, home, command)
  const events = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse) : [])
  const plugin = async () => (await import(pathToFileURL(config('install').path).href)).default
  return { home, config, events, plugin, command }
}

test('OpenCode isolates the fixture home, installs idempotently and refuses to overwrite user scripts', (t) => {
  const { home, config, command } = fixture(t)
  const path = join(home, '.config/opencode/plugins/coagent.js')
  assert.deepEqual(openCodeRoots(home), [
    join(home, '.config/opencode'),
    join(home, '.local/share/opencode/opencode.db'),
  ])
  assert.equal(config('inspect').installed, false)
  assert.equal(existsSync(path), false)
  assert.equal(config('install').path, path)
  const original = readFileSync(path, 'utf8')
  assert.equal(config('inspect').installed, true)
  config('install')
  assert.deepEqual(readdirSync(dirname(path)), ['coagent.js'])
  assert.throws(() => openCodeConfig('install', home, command + ' && other'))
  const rerouted = command.replace('launcher.mjs', 'other.mjs')
  openCodeConfig('install', home, rerouted)
  assert.equal(config('inspect').installed, false)
  assert.equal(readdirSync(dirname(path)).filter((f) => f.endsWith('.bak')).length, 1)
  config('remove')
  assert.equal(existsSync(path), false)
  config('remove')
  writeFileSync(path, original + '\n// local change')
  assert.equal(config('inspect').invalid, true)
  assert.throws(() => config('install'))
  assert.throws(() => config('remove'))
  assert.equal(readFileSync(path, 'utf8'), original + '\n// local change')
})

test('OpenCode V1 server passes human prompt, injects once and sends only visible reply text', async (t) => {
  const { plugin, home, events } = fixture(t)
  const { server } = await plugin()
  const client = {
    session: {
      get: async ({ path }) => ({
        data: { directory: home, parentID: path.id === 'child' ? 'main' : undefined },
      }),
      messages: async () => ({
        data: [
          {
            info: { role: 'assistant' },
            parts: [
              { type: 'reasoning', text: 'secret' },
              { type: 'tool', text: 'secret' },
              { type: 'text', text: 'answer' },
            ],
          },
        ],
      }),
    },
  }
  const hooks = await server({ client, directory: home })
  const request = { sessionID: 'main' }
  const output = { system: [] }
  await hooks['chat.message'](request, {
    parts: [
      { type: 'text', text: 'ask' },
      { type: 'text', text: 'secret', synthetic: true },
      { type: 'text', text: 'secret', ignored: true },
    ],
  })
  const title = { system: ['You are a title generator. You output ONLY a thread title. Nothing else.'] }
  await hooks['experimental.chat.system.transform'](request, title)
  assert.equal(title.system.length, 1)
  assert.deepEqual(events(), [])
  await hooks['experimental.chat.system.transform'](request, output)
  await hooks['experimental.chat.system.transform'](request, output)
  await hooks['experimental.chat.system.transform']({ sessionID: 'child' }, output)
  await hooks.event({ event: { type: 'session.idle', properties: request } })
  assert.deepEqual(output.system, ['shared main'])
  assert.deepEqual(events(), [
    { hook_event_name: 'UserPromptSubmit', session_id: 'main', cwd: home, prompt: 'ask' },
    { hook_event_name: 'Stop', session_id: 'main', cwd: home, last_assistant_message: 'answer' },
  ])
})

test('OpenCode V2 server uses the session directory, excludes reasoning and unregisters the listener', async (t) => {
  const { home, plugin, events } = fixture(t)
  const hooks = {}
  const { setup } = await plugin()
  let signal
  const trigger = Promise.withResolvers(),
    done = Promise.withResolvers()
  const dispose = await setup({
    session: {
      hook: async (name, cb) => {
        hooks[name] = cb
      },
      get: async () => ({ location: { directory: home } }),
    },
    event: {
      async *subscribe(input) {
        signal = input.signal
        await trigger.promise
        yield { type: 'session.reasoning.ended', data: { text: 'secret', sessionID: 'v2' } }
        yield { type: 'session.text.ended', data: { text: 'answer', sessionID: 'v2' } }
        done.resolve()
      },
    },
  })
  const event = { sessionID: 'v2', prompt: { text: 'ask' }, system: [] }
  await hooks.prompt(event)
  await hooks.context(event)
  trigger.resolve()
  await done.promise
  dispose()
  assert.equal(signal.aborted, true)
  assert.deepEqual(event.system, [{ type: 'text', text: 'shared v2' }])
  assert.deepEqual(
    events().map((e) => e.prompt || e.last_assistant_message),
    ['ask', 'answer'],
  )
})

test('OpenCode reads V1 and V2 SQLite, with overlapping timestamps, project membership and role filters', async (t) => {
  const { home } = fixture(t)
  const [, file] = openCodeRoots(home)
  mkdirSync(dirname(file), { recursive: true })
  const db = new DatabaseSync(file)
  const cursors = new Map(),
    issues = []
  const read = (opts = {}) =>
    Array.fromAsync(openCodeHistory(home, { cursors, onIssue: (s) => issues.push(s), ...opts }))
  try {
    db.exec(
      [
        'PRAGMA journal_mode=WAL',
        'CREATE TABLE session(id TEXT PRIMARY KEY,directory TEXT,parent_id TEXT)',
        'CREATE TABLE message(id TEXT PRIMARY KEY,session_id TEXT,data TEXT,time_created INTEGER)',
        'CREATE TABLE part(id TEXT PRIMARY KEY,message_id TEXT,data TEXT)',
        'CREATE TABLE session_v2(id TEXT PRIMARY KEY,directory TEXT,parent_id TEXT)',
        'CREATE TABLE session_message(id TEXT PRIMARY KEY,session_id TEXT,type TEXT,data TEXT,time_created INTEGER,time_updated INTEGER)',
        'CREATE TABLE session_part(message_id TEXT,ordinal INTEGER,type TEXT,data TEXT)',
      ].join(';'),
    )
    db.prepare("INSERT INTO session VALUES ('s1',?,NULL)").run(home)
    db.prepare("INSERT INTO message VALUES ('m1','s1',?,1000)").run(JSON.stringify({ role: 'user' }))
    const part = db.prepare("INSERT INTO part VALUES(?,'m1',?)")
    part.run('a', JSON.stringify({ type: 'text', text: 'question' }))
    part.run('b', JSON.stringify({ type: 'text', synthetic: true, text: 'secret' }))
    part.run('c', JSON.stringify({ type: 'reasoning', text: 'secret' }))
    db.prepare("INSERT INTO session_v2 VALUES ('s2',?,NULL),('s3',?,'s2')").run(home, home)
    const msg = db.prepare('INSERT INTO session_message VALUES(?,?,?,?,2000,2000)')
    msg.run('u', 's2', 'user', JSON.stringify({ text: 'ask' }))
    msg.run('s', 's2', 'synthetic', JSON.stringify({ text: 'secret' }))
    msg.run('c', 's3', 'user', JSON.stringify({ text: 'child' }))
    msg.run(
      'a',
      's2',
      'assistant',
      JSON.stringify({
        content: [
          { type: 'reasoning', text: 'secret' },
          { type: 'text', text: 'end' },
        ],
      }),
    )
    const part2 = db.prepare("INSERT INTO session_part VALUES ('a',?,?,?)")
    part2.run(0, 'reasoning', JSON.stringify({ text: 'secret' }))
    part2.run(1, 'text', JSON.stringify({ text: 'answer' }))
    const rows = await read()
    assert.deepEqual(rows.map((r) => r.text).sort(), ['answer\nend', 'ask', 'question'])
    assert.deepEqual(
      rows.find((r) => r.session === 's1'),
      { agent: 'opencode', role: 'user', session: 's1', at: 1000, cwd: home, text: 'question' },
    )
    assert.deepEqual(await read(), [])
    msg.run('new', 's2', 'user', JSON.stringify({ text: 'new' }))
    assert.deepEqual(
      (await read()).map((r) => r.text),
      ['new'],
    )
    assert.deepEqual(await read({ cursors: new Map(), filterCwd: () => false }), [])
    assert.deepEqual((await read({ cursors: new Map(), since: 1500 })).map((r) => r.text).sort(), [
      'answer\nend',
      'ask',
      'new',
    ])
    assert.deepEqual(issues, [])
  } finally {
    db.close()
  }
  const siblings = readdirSync(dirname(file))
  await read({ cursors: new Map() })
  assert.deepEqual(readdirSync(dirname(file)), siblings)
})
