import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { Store, groupConfig } from '../backend/store.mjs'
import { handleHook } from '../backend/hook.mjs'

function fixture(t, options = {}) {
  const home = mkdtempSync(join(tmpdir(), 'coagent-task-'))
  const cwd = join(home, '我的项目'),
    other = join(home, 'sibling'),
    sub = join(cwd, 'src')
  for (const dir of [join(cwd, '.git'), other, sub]) mkdirSync(dir, { recursive: true })
  const store = new Store(home),
    hook = new Store(home)
  t.after(() => {
    hook.close()
    store.close()
    rmSync(home, { recursive: true, force: true, maxRetries: 4 })
  })
  const g = groupConfig(
    {
      name: 'all',
      members: ['codex', 'claude', 'dsh'],
      inject: true,
      live: true,
      scope: 'global',
      ...options,
    },
    [],
  )
  store.save(g)
  const send = (patch = {}) => {
    const id = randomUUID()
    store.addTask({
      id,
      gid: g.id,
      agent: 'claude',
      cwd,
      question: '汇报开发进度',
      context: '只能交给指定成员的资料',
      at: Date.now(),
      ...patch,
    })
    return id
  }
  const record = (text, overrides = {}, source = 'hook') =>
    hook.record(
      g,
      { agent: 'claude', cwd: sub, session: 'sess', role: 'assistant', at: Date.now(), text, ...overrides },
      source,
    )
  const inbox = (agent = 'claude', path = cwd) => hook.tool(agent, path, 'coagent_inbox')
  const reply = (id, text, agent = 'claude', path = cwd) =>
    hook.tool(agent, path, 'coagent_reply', { id, text })
  return { store, hook, cwd, other, sub, g, send, record, inbox, reply, home }
}

test('targeted tasks are reserved for a single project and recipient, even in global groups', (t) => {
  const { store, hook, cwd, other, sub, g, send, record, inbox, reply } = fixture(t)
  const id = send()
  assert.throws(() => send({ agent: 'antigravity' }))
  assert.throws(() => send({ gid: 'foreign' }))
  assert.throws(() => send({ cwd: 'relative' }))
  assert.throws(() => reply(id, '未送达'))
  assert.equal(hook.context('claude', cwd, 'desk', { desk: true }), '')
  assert.equal(hook.context('claude', cwd, 'preview', { preview: true }), '')
  assert.equal(hook.context('claude', other, 'sess'), '')
  assert.equal(hook.context('codex', cwd, 'sess'), '')
  assert.deepEqual(inbox('codex'), { messages: [] })
  assert.deepEqual(inbox('claude', other), { messages: [] })
  assert.equal(store.task(id).state, 'queued')
  const marker = '[CoAgent:reply:' + id + ']'
  assert.equal(record(marker + '\n未送达'), false)
  const payload = hook.tx(() => hook.context('claude', sub, 'sess'))
  assert.ok(payload.includes(marker))
  assert.match(payload, /汇报开发进度/)
  assert.match(payload, /只能交给指定成员的资料/)
  assert.equal(store.task(id).state, 'delivered')
  assert.equal(hook.context('claude', sub, 'sess', { delta: true }), '')
  assert.equal(hook.context('claude', cwd, 'other'), '')
  assert.equal(store.list().total, 0)
  assert.equal(record(marker + '\n伪造', { session: 'other' }), false)
  assert.equal(record(marker + '\n伪造', { agent: 'dsh' }), false)
  assert.equal(record(marker + '\n伪造', { role: 'user' }), false)
  assert.equal(record(marker + '\n伪造', { cwd: other }), false)
  assert.equal(record('举例 ' + marker + '\n伪造'), false)
  assert.equal(record(marker + '\n'), false)
  assert.equal(record('普通会话'), true)
  assert.equal(store.task(id).state, 'delivered')
  const answer = marker + '\n交接完成\ntoken=secret-raw'
  assert.equal(
    hook.tx(() => record(answer)),
    true,
  )
  const done = store.task(id)
  assert.equal(done.state, 'done')
  assert.equal(done.shared, true)
  assert.equal(done.answer, '交接完成\ntoken=[已隐藏]')
  assert.ok(done.end <= Date.now())
  assert.equal(record(answer), false)
  assert.equal(record(answer, {}, 'history'), false)
  assert.throws(() => reply(id, 'second'))
  assert.deepEqual(inbox(), { messages: [] })
  const rows = store.list().items
  assert.equal(rows.filter((row) => row.source === 'desk').length, 2)
  assert.equal(rows.length, 3)
  const visible = store.context('dsh', cwd, 'other')
  assert.match(visible, /汇报开发进度/)
  assert.match(visible, /交接完成/)
  assert.doesNotMatch(visible, /CoAgent:reply|伪造|只能交给指定成员|secret-raw/)
  assert.ok(!store.all('SELECT body FROM memory WHERE gid=?', g.id).some((item) => item.body.includes(id)))
})

test('MCP delivers unexpired tasks to their named recipient and accepts one reply without live sync', (t) => {
  const { store, hook, cwd, other, send, inbox, reply } = fixture(t, { live: false, inject: false })
  const id = send()
  assert.equal(hook.context('claude', cwd, 's'), '')
  const tasks = hook.tx(() => inbox()).tasks
  assert.equal(tasks.length, 1)
  assert.equal(tasks[0].id, id)
  assert.equal(tasks[0].question, '汇报开发进度')
  assert.equal(store.task(id).state, 'delivered')
  assert.deepEqual(inbox().tasks, tasks)
  assert.throws(() => reply(id, 'spoof', 'dsh'))
  assert.throws(() => reply(id, 'spoof', 'claude', other))
  assert.throws(() => reply(id, ' '))
  assert.deepEqual(
    hook.tx(() => reply(id, '完成')),
    { replied: true },
  )
  assert.equal(store.task(id).shared, false)
  assert.equal(store.task(id).answer, '完成')
  assert.equal(store.list().total, 0)
  assert.deepEqual(inbox(), { messages: [] })
  assert.throws(() => reply(id, 'again'))
})

test('real hook acknowledges a desk request when ambient hooks are muted, without mixing in extra memory', (t) => {
  const { store, hook, g, cwd, send } = fixture(t, { live: false })
  store.tool('codex', cwd, 'coagent_remember', { text: 'private reference' })
  const id = send({ context: '' })
  const event = { session_id: 'abc', cwd }
  const result = handleHook(hook, 'claude', { ...event, hook_event_name: 'SessionStart' })
  assert.doesNotMatch(result.hookSpecificOutput.additionalContext, /private reference/)
  assert.equal(
    handleHook(hook, 'claude', { ...event, hook_event_name: 'UserPromptSubmit', prompt: '继续' }),
    undefined,
  )
  handleHook(hook, 'claude', {
    ...event,
    hook_event_name: 'Stop',
    last_assistant_message: '[CoAgent:reply:' + id + ']\n已完成',
  })
  assert.equal(store.task(id).answer, '已完成')
  assert.equal(store.list({ gid: g.id }).total, 1)
})

test('expiration, cancellation, pause, reconfiguration and removal revoke queued and delivered tasks', (t) => {
  const { store, g, send, inbox, reply } = fixture(t)
  const expired = send()
  store.run('UPDATE desk_tasks SET at=? WHERE id=?', Date.now() - 3600001, expired)
  assert.equal(store.task(expired), undefined)
  assert.deepEqual(inbox(), { messages: [] })
  assert.throws(() => reply(expired, 'late'))
  store.pruneTasks()
  assert.equal(store.one('SELECT count(*) AS n FROM desk_tasks').n, 0)
  const dropped = send()
  inbox()
  store.dropTask(dropped)
  assert.equal(store.task(dropped), undefined)
  assert.throws(() => reply(dropped, 'late'))
  for (const action of ['pause', 'update', 'remove']) {
    const received = send()
    inbox()
    const queued = send()
    if (action === 'remove') store.remove(g)
    else store.save({ ...g, paused: action === 'pause', name: 'new' })
    assert.equal(store.task(received), undefined)
    assert.equal(store.task(queued), undefined)
    assert.throws(() => reply(received, 'late'))
    if (action === 'pause') store.save(g)
  }
})

test('desk reads its own turns, only within the project, without mutating delivery state', (t) => {
  const { store, g, cwd, sub, other, record } = fixture(t)
  record('自己的上一轮')
  record('其他人回复', { agent: 'dsh' })
  record('其他项目回复', { cwd: other, agent: 'dsh' })
  store.tool('codex', other, 'coagent_send', { to: 'claude', text: '其他项目留言' })
  store.tool('codex', cwd, 'coagent_send', { to: 'claude', text: '项目留言' })
  const preview = store.context('claude', sub, 's', { desk: true })
  assert.match(preview, /自己的上一轮/)
  assert.match(preview, /其他人回复/)
  assert.match(preview, /项目留言/)
  assert.doesNotMatch(preview, /其他项目/)
  assert.equal(store.all('SELECT * FROM seen WHERE gid=?', g.id).length, 0)
  assert.equal(store.all('SELECT * FROM mail WHERE delivered=1').length, 0)
  const ordinary = store.context('claude', cwd, 's')
  assert.doesNotMatch(ordinary, /自己的上一轮/)
  assert.match(ordinary, /其他项目回复/)
})

test('a pending handoff does not suppress subsequent deltas or repeat previously filtered context', (t) => {
  const { store, hook, cwd, other, send } = fixture(t)
  store.tool('codex', other, 'coagent_send', { to: 'claude', text: 'other project mail' })
  store.tool('codex', cwd, 'coagent_remember', { text: 'old discussion' })
  const id = send({ context: '' })
  const read = () => hook.context('claude', cwd, 'first', { delta: true })
  assert.match(hook.context('claude', cwd, 'first'), /CoAgent:reply/)
  assert.equal(read(), '')
  store.tool('codex', cwd, 'coagent_remember', { text: 'new turn' })
  store.tool('codex', other, 'coagent_remember', { text: 'other project memory' })
  const delta = read()
  assert.match(delta, /new turn/)
  assert.doesNotMatch(delta, /old discussion|CoAgent:reply|other project/)
  assert.equal(store.task(id).state, 'delivered')
})

test('the last desk exchange survives a crowded project without duplicate injection', (t) => {
  const { store, g, cwd, record } = fixture(t)
  for (let i = 0; i < 12; i++) record('置顶 ' + i + 'x'.repeat(900))
  store.run('UPDATE memory SET pinned=1')
  for (const [role, text] of [
    ['user', '最后一次提问'],
    ['assistant', '最新答复'],
  ]) {
    store.record(g, { agent: 'claude', cwd, at: Date.now(), session: 'newest', role, text }, 'desk')
  }
  const outgoing = store.context('codex', cwd, 's', { desk: true })
  assert.equal(outgoing.match(/最新答复/g)?.length, 1)
  assert.equal(outgoing.match(/最后一次提问/g)?.length, 1)
  assert.match(outgoing, /置顶/)
})

test(
  'real MCP process returns exactly one project-scoped answer to the desktop store',
  { timeout: 20000 },
  async (t) => {
    const { home, cwd, store, send } = fixture(t, { inject: false })
    const id = send()
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [
        '--disable-warning=ExperimentalWarning',
        fileURLToPath(new URL('../backend/main.mjs', import.meta.url)),
        'mcp',
        'claude',
        home,
        home,
        cwd,
      ],
      cwd,
      stderr: 'pipe',
    })
    const client = new Client({ name: 'inbox-test', version: '1' })
    try {
      await client.connect(transport)
      const call = (name, args = {}) => client.callTool({ name, arguments: args })
      const inbox = await call('coagent_inbox')
      assert.equal(inbox.structuredContent.tasks[0].id, id)
      assert.equal(store.task(id).state, 'delivered')
      const reply = await call('coagent_reply', { id, text: 'MCP 中文回复' })
      assert.equal(reply.structuredContent.replied, true)
      assert.equal(store.task(id).answer, 'MCP 中文回复')
      assert.equal((await call('coagent_reply', { id, text: 'duplicate' })).isError, true)
      assert.deepEqual((await call('coagent_inbox')).structuredContent, { messages: [] })
      assert.equal(store.list().total, 2)
    } finally {
      await client.close()
    }
  },
)
