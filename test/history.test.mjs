import assert from 'node:assert/strict'
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { constants, zstdCompressSync } from 'node:zlib'
import { pathToFileURL } from 'node:url'
import { historyRoots, readHistory } from '../backend/history.mjs'

const at = Date.parse('2026-03-02T12:34:56Z')
const timestamp = new Date(at).toISOString()
const jsonl = (...rows) => rows.map((r) => JSON.stringify(r) + '\n').join('')
const block = (text) => ({ type: 'text', text })
const frame = (...rows) =>
  zstdCompressSync(jsonl(...rows), { params: { [constants.ZSTD_c_checksumFlag]: 1 } })
function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'coagent-history-'))
  t.after(() => {
    assert.equal(dirname(resolve(home)), resolve(tmpdir()))
    rmSync(home, { recursive: true, force: true })
  })
  function write(path, data) {
    const file = join(home, path)
    mkdirSync(dirname(file), { recursive: true })
    if (typeof data === 'function') {
      const db = new DatabaseSync(file)
      try {
        data(db)
      } finally {
        db.close()
      }
    } else writeFileSync(file, data)
    return file
  }
  const issues = []
  const read = (agent, opts) =>
    Array.fromAsync(readHistory(agent, home, { onIssue: (e) => issues.push(e), ...opts }))
  return { home, cwd: join(home, '工作 目录'), read, write, issues }
}

test('history roots respect a supplied home even with custom environment settings', (t) => {
  const { home } = fixture(t)
  for (const key of ['CODEX_HOME', 'CLAUDE_CONFIG_DIR', 'DSH_HOME']) {
    const old = process.env[key]
    process.env[key] = join(home, 'unrelated')
    t.after(() => (old === undefined ? delete process.env[key] : (process.env[key] = old)))
  }
  assert.deepEqual(historyRoots('codex', home), [join(home, '.codex')])
  assert.deepEqual(historyRoots('claude', home), [join(home, '.claude', 'projects')])
  assert.deepEqual(historyRoots('dsh', home), [join(home, '.dsh', 'sessions')])
  assert.deepEqual(historyRoots('unknown', home), [])
})

test('Codex rollout and archived chunks expose only visible human and assistant messages', async (t) => {
  const { write, read, cwd, issues } = fixture(t)
  const header = { type: 'session_meta', payload: { id: 'test-session', cwd } }
  const item = (role, text) => ({
    timestamp,
    type: 'response_item',
    payload: { type: 'message', role, content: [block(text)] },
  })
  const event = (payload) => ({ timestamp, type: 'event_msg', payload })
  write(
    '.codex/sessions/2026/03/02/rollout-first.jsonl',
    jsonl(
      header,
      item('developer', 'secret'),
      item('user', '# AGENTS.md instructions for project'),
      item('user', '<environment_context>secret'),
      item('user', '<hook_context>secret'),
      event({ type: 'user_message', message: '问' }),
      item('user', '问'),
      event({ type: 'agent_reasoning', message: 'secret' }),
      event({
        type: 'item_completed',
        item: { type: 'AgentMessage', content: [{ type: 'Text', text: '答' }] },
      }),
      item('assistant', '答'),
      item('user', '继续'),
      item('assistant', '[CoAgent:memory]\nsecret'),
    ),
  )
  write(
    '.codex/archived_sessions/rollout-second.jsonl.zst',
    frame(header, event({ type: 'item_completed', item: { type: 'UserMessage', content: [block('归档')] } })),
  )
  write(
    '.codex/sessions/rollout-child.jsonl',
    jsonl(
      { type: 'session_meta', payload: { id: 'child', cwd, source: { subagent: {} } } },
      item('user', 'secret'),
    ),
  )
  const events = await read('codex')
  assert.deepEqual(
    events.map((e) => e.text),
    ['问', '答', '继续', '归档'],
  )
  assert.deepEqual(events[0], { agent: 'codex', session: 'test-session', at, cwd, role: 'user', text: '问' })
  assert.deepEqual(await read('codex', { filterCwd: () => false }), [])
  assert.deepEqual(await read('codex', { since: at + 1 }), [])
  assert.deepEqual(issues, [])
})

test('Codex desktop requires an explicit project, reads local turns and leaves SQLite untouched', async (t) => {
  const { write, read, cwd, issues } = fixture(t)
  write('.codex/state_5.sqlite', (db) => {
    db.exec('CREATE TABLE threads(id TEXT,cwd TEXT)')
    db.prepare('INSERT INTO threads VALUES (?,?)').run('main', cwd)
  })
  const file = write('.codex/thread_history_1.sqlite', (db) => {
    db.exec('PRAGMA journal_mode=WAL')
    db.exec('CREATE TABLE thread_items(thread_id TEXT,created_at_ms INTEGER,item_json TEXT)')
    const stmt = db.prepare('INSERT INTO thread_items VALUES (?,?,?)')
    for (const id of ['main', 'unknown']) {
      stmt.run(id, at, JSON.stringify({ type: 'userMessage', content: [block('用户')] }))
      stmt.run(id, at, JSON.stringify({ type: 'reasoning', text: 'secret' }))
      stmt.run(id, at, JSON.stringify({ type: 'agentMessage', text: '回复' }))
    }
  })
  const before = readFileSync(file)
  const siblings = readdirSync(dirname(file))
  const cursor = { cursors: new Map() }
  assert.deepEqual(
    (await read('codex', cursor)).map((e) => e.text),
    ['用户', '回复'],
  )
  assert.deepEqual(readFileSync(file), before)
  assert.deepEqual(readdirSync(dirname(file)), siblings)
  assert.deepEqual(await read('codex', cursor), [])
  const writer = new DatabaseSync(file)
  try {
    writer
      .prepare('INSERT INTO thread_items VALUES (?,?,?)')
      .run('main', at, JSON.stringify({ type: 'agentMessage', text: '追加' }))
    assert.deepEqual(
      (await read('codex', cursor)).map((e) => e.text),
      ['追加'],
    )
  } finally {
    writer.close()
  }
  assert.deepEqual(issues, [])
})

test('Codex desktop yields to the UI even when project filters drop a whole scan batch', async (t) => {
  const { write, read, cwd, issues } = fixture(t)
  write('.codex/state_5.sqlite', (db) => {
    db.exec('CREATE TABLE threads(id TEXT,cwd TEXT)')
    const insert = db.prepare('INSERT INTO threads VALUES (?,?)')
    insert.run('other', join(cwd, 'other'))
    insert.run('selected', cwd)
  })
  write('.codex/thread_history_1.sqlite', (db) => {
    db.exec('CREATE TABLE thread_items(thread_id TEXT,created_at_ms INTEGER,item_json TEXT)')
    const insert = db.prepare('INSERT INTO thread_items VALUES (?,?,?)')
    db.exec('BEGIN')
    for (let i = 0; i < 100; i++)
      insert.run('other', at + i, JSON.stringify({ type: 'agentMessage', text: 'excluded' }))
    insert.run('selected', at + 100, JSON.stringify({ type: 'agentMessage', text: 'included' }))
    db.exec('COMMIT')
  })
  // Advance a monotonic clock without relying on the machine's I/O speed.
  let now = 0
  t.mock.method(performance, 'now', () => now)
  let skipped = 0
  let skippedAtTick
  const options = {
    cursors: new Map(),
    filterCwd(path) {
      if (path === cwd) return true
      if (++skipped === 1) {
        setImmediate(() => (skippedAtTick = skipped))
        now += 50
      }
      return false
    },
  }
  const events = await read('codex', options)
  assert.equal(skipped, 100)
  assert.equal(skippedAtTick, 1)
  assert.deepEqual(
    events.map((e) => e.text),
    ['included'],
  )
  assert.deepEqual(await read('codex', options), [])
  assert.deepEqual(issues, [])
})

test('Claude excludes synthetic messages, tool results, thinking and malformed lines and resumes at a partial UTF-8 line', async (t) => {
  const { write, read, cwd, issues } = fixture(t)
  const msg = (type, content) => ({
    type,
    message: { role: type, content },
    cwd,
    timestamp,
    sessionId: 'test',
  })
  const cursor = { cursors: new Map() }
  const tail = Buffer.from(jsonl(msg('user', '新增')))
  const cut = tail.indexOf('增') + 1
  const file = write(
    '.claude/projects/folder/test.jsonl',
    Buffer.concat([
      Buffer.from(
        'malformed\n' +
          'x'.repeat(3 * 1024 * 1024) +
          '\n' +
          jsonl(
            msg('user', '<system-reminder>secret'),
            msg('user', [{ type: 'tool_result', content: 'secret' }, block('secret')]),
            { ...msg('user', 'secret'), isMeta: true },
            { ...msg('user', 'secret'), isCompactSummary: true },
            msg('user', '问题'),
            msg('assistant', [{ type: 'thinking', thinking: 'secret' }, block('回答')]),
          ),
      ),
      tail.subarray(0, cut),
    ]),
  )
  assert.deepEqual(
    (await read('claude', cursor)).map((e) => e.text),
    ['问题', '回答'],
  )
  assert.equal(issues.length, 2)
  assert.deepEqual(await read('claude', cursor), [])
  appendFileSync(file, tail.subarray(cut))
  assert.deepEqual(
    (await read('claude', cursor)).map((e) => e.text),
    ['新增'],
  )
  writeFileSync(file, jsonl(msg('user', '缩短后重建')).trimEnd())
  assert.deepEqual(
    (await read('claude', cursor)).map((e) => e.text),
    ['缩短后重建'],
  )
})

test('DSH reads the latest generation of multi-frame Zstd logs, no injected user or reasoning, and incremental appends', async (t) => {
  const { write, read, cwd, issues } = fixture(t)
  const header = { type: 'session', id: 'd1', cwd, version: 3 }
  const user = (text, kind = 'user') => ({
    type: 'user/message',
    time: at,
    data: { source: { kind }, content: [block(text)] },
  })
  const assistant = {
    type: 'assistant/message',
    time: at,
    data: {
      message: { content: [{ type: 'reasoning', text: 'secret' }, block('第二条')] },
      stream: ['secret'],
    },
  }
  const base = '.dsh/sessions/project/session-id/session'
  write(base + '.jsonl', jsonl(header, user('旧版')))
  const file = write(
    base + '.v3.jsonl.zstd',
    Buffer.concat([
      frame(header),
      frame(user('首条'), user('secret', 'skill-invocation')),
      frame({ type: 'tool/result', data: 'x'.repeat(200000) }),
      frame(assistant),
    ]),
  )
  const cursor = { cursors: new Map() }
  assert.deepEqual(
    (await read('dsh', cursor)).map((e) => e.text),
    ['首条', '第二条'],
  )
  appendFileSync(file, frame(user('第三条')))
  assert.deepEqual(
    (await read('dsh', cursor)).map((e) => e.text),
    ['第三条'],
  )
  assert.deepEqual(await read('dsh', { filterCwd: () => false }), [])
  assert.deepEqual(issues, [])
})

test('Antigravity resolves exactly one workspace and does not expose metadata or thinking', async (t) => {
  const { write, read, cwd, issues } = fixture(t)
  const root = '.gemini/antigravity/'
  write(root + 'conversation_summaries.db', (db) => {
    db.exec('CREATE TABLE conversation_summaries(conversation_id TEXT,workspace_uris TEXT)')
    const stmt = db.prepare('INSERT INTO conversation_summaries VALUES (?,?)')
    stmt.run('session1', JSON.stringify([pathToFileURL(cwd).href]))
    stmt.run('mixed', JSON.stringify([pathToFileURL(cwd).href, 'file:///other']))
  })
  for (const id of ['session1', 'mixed', 'missing']) {
    write(
      root + 'brain/' + id + '/.system_generated/logs/transcript_full.jsonl',
      jsonl(
        {
          type: 'USER_INPUT',
          source: 'USER_EXPLICIT',
          content: '<USER_REQUEST>提问</USER_REQUEST>\n<ADDITIONAL_METADATA>secret',
          created_at: timestamp,
        },
        { type: 'USER_INPUT', source: 'SYSTEM', content: 'secret', created_at: timestamp },
        {
          type: 'PLANNER_RESPONSE',
          source: 'MODEL',
          content: '回复',
          thinking: 'secret',
          created_at: timestamp,
        },
      ),
    )
  }
  const events = await read('antigravity')
  assert.deepEqual(
    events.map((e) => e.text),
    ['提问', '回复'],
  )
  assert.equal(events[0].cwd, cwd)
  assert.equal(issues.length, 1)
})

test('Antigravity CLI uses its workspace index; append and transcript rewrites both work', async (t) => {
  const { write, read, cwd, issues } = fixture(t)
  const base = '.gemini/antigravity-cli/'
  write(base + 'history.jsonl', jsonl({ conversationId: 'c1', workspace: cwd, display: 'unrelated context' }))
  const step = (content) =>
    jsonl({ source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', content, created_at: timestamp })
  const file = write(base + 'brain/c1/.system_generated/logs/transcript.jsonl', step('first'))
  const cursor = { cursors: new Map() }
  assert.deepEqual(
    (await read('antigravity', cursor)).map((e) => e.text),
    ['first'],
  )
  appendFileSync(file, step('second'))
  assert.deepEqual(
    (await read('antigravity', cursor)).map((e) => e.text),
    ['second'],
  )
  writeFileSync(file, step('a larger replacement') + step('tail'))
  assert.deepEqual(
    (await read('antigravity', cursor)).map((e) => e.text),
    ['a larger replacement', 'tail'],
  )
  assert.deepEqual(issues, [])
})

test('DSH optional SQLite provider respects inherited prefixes and both event codecs', async (t) => {
  const { write, read, cwd, issues } = fixture(t)
  write('.dsh/sessions/.segments/sessions.sqlite', (db) => {
    db.exec(
      'CREATE TABLE session_summary(session_id, cwd, inherited_count, origin); CREATE TABLE session_events(session_id, seq, type, time, codec, data)',
    )
    db.prepare('INSERT INTO session_summary VALUES(?,?,?,?)').run('id', cwd, 1, null)
    const insert = db.prepare('INSERT INTO session_events VALUES (?,?,?,?,?,?)')
    insert.run('id', 0, 'user/message', at, 0, jsonl({ content: [block('inherited')] }))
    insert.run('id', 1, 'user/message', at, 0, jsonl({ content: [block('request')] }))
    insert.run('id', 2, 'assistant/message', at, 1, frame({ message: { content: [block('response')] } }))
  })
  assert.deepEqual(
    (await read('dsh')).map((e) => e.text),
    ['request', 'response'],
  )
  assert.deepEqual(issues, [])
})
