import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, existsSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { setTimeout as wait } from 'node:timers/promises'
import { Service, cli } from '../backend/service.mjs'
import { serve } from '../backend/server.mjs'
import { groupConfig, project, clean } from '../backend/store.mjs'
import { handleHook } from '../backend/hook.mjs'

function environment(t) {
  const home = mkdtempSync(join(tmpdir(), 'CoAgent 双向交接 '))
  const data = join(home, 'data'),
    cwd = join(home, 'My Project'),
    other = join(home, 'Other')
  mkdirSync(join(cwd, '.git'), { recursive: true })
  mkdirSync(join(cwd, 'src'))
  mkdirSync(other)
  const app = new Service(data, home)
  t.after(() => {
    if (!app.closed) app.close()
    if (dirname(home) === resolve(tmpdir())) rmSync(home, { recursive: true, force: true, maxRetries: 5 })
  })
  const options = {
    name: 'paired',
    scope: 'project',
    members: ['codex', 'claude'],
    live: true,
    history: true,
    inject: true,
  }
  function launch(agent, event, fields = {}) {
    const [bin, ...args] = cli(data, home, agent, 'hook')
    const r = spawnSync(bin, args, {
      input: JSON.stringify({ hook_event_name: event, session_id: agent, cwd, ...fields }),
      encoding: 'utf8',
      windowsHide: true,
      timeout: 5500,
    })
    assert.equal(r.status, 0, r.stderr)
    const out = JSON.parse(r.stdout || '{}')
    return out.hookSpecificOutput?.additionalContext || ''
  }
  const settled = async () => {
    for (let i = 0; i < 250; i++) {
      if (!app.sync.running) return
      await wait(30)
    }
    assert.fail('history import timed out')
  }
  return { home, cwd, app, data, store: app.store, other, options, launch, settled }
}
test('paired CLI hooks deliver the other side once per new turn, from separate processes with UI closed', async (t) => {
  const { home, cwd, other, data, app, options, launch, settled } = environment(t)
  app.configure(options)
  await settled()
  const path = join(home, '.codex/hooks.json')
  const registered = JSON.parse(readFileSync(path, 'utf8'))
  assert.match(registered.hooks.SessionStart[0].hooks[0].command, /main\.mjs/)
  assert.ok(existsSync(join(home, '.claude/settings.json')))
  assert.ok(!existsSync(join(home, '.gemini/config/hooks.json')))
  app.close()
  launch('claude', 'UserPromptSubmit', { prompt: '只使用项目内的缓存' })
  launch('claude', 'Stop', { last_assistant_message: '完成本地缓存，会话决策 T-302' })
  assert.equal(launch('codex', 'SessionStart', { cwd: other }), '')
  const context = launch('codex', 'SessionStart', { cwd: join(cwd, 'src') })
  assert.match(context, /只使用项目内的缓存/)
  assert.match(context, /T-302/)
  assert.equal(launch('codex', 'UserPromptSubmit', { prompt: '继续' }), '')
  launch('claude', 'Stop', { last_assistant_message: '新记录 EXAMPLE' })
  const delta = launch('codex', 'UserPromptSubmit', { prompt: '继续2' })
  assert.match(delta, /EXAMPLE/)
  assert.doesNotMatch(delta, /T-302/)
  launch('codex', 'Stop', { last_assistant_message: '缓存功能已测试' })
  assert.match(launch('claude', 'SessionStart'), /缓存功能已测试/)
  assert.equal(launch('dsh', 'SessionStart'), '')
  const reopen = new Service(data, home)
  try {
    assert.equal(reopen.store.list().total, 6)
    reopen.configure({ id: reopen.store.groups()[0].id }, true)
    assert.equal(launch('codex', 'SessionStart'), '')
    assert.doesNotMatch(readFileSync(path, 'utf8'), /main\.mjs/)
  } finally {
    reopen.close()
  }
})
test('two independent groups with same cwd, targeted message routing, preview, suspension and revocation', async (t) => {
  const { app, store, cwd, other, options, settled } = environment(t)
  const { group } = app.configure(options)
  app.configure({ ...options, name: 'second', members: ['dsh', 'antigravity'] })
  await settled()
  assert.throws(() => app.configure({ ...options, members: ['codex', 'dsh'] }))
  const call = (a, tool, args, dir = cwd) => store.tool(a, dir, 'coagent_' + tool, args)
  call('dsh', 'remember', { text: 'private to pair B' })
  const ag = handleHook(store, 'antigravity', {
    hookEventName: 'SessionStart',
    workspacePaths: [cwd],
    conversationId: 'A',
  })
  assert.match(ag.injectSteps[0].systemMessage.systemMessage, /private to pair B/)
  assert.equal(call('codex', 'search', {}).total, 0)
  assert.deepEqual(call('codex', 'peers').peers, ['claude'])
  assert.throws(() => call('codex', 'send', { to: 'dsh', text: 'unapproved' }))
  call('claude', 'send', { to: 'codex', text: 'hello' })
  assert.equal(call('codex', 'inbox', {}, other).messages.length, 0)
  assert.match(app.api('preview', { agent: 'codex', cwd }).text, /hello/)
  assert.match(store.context('codex', cwd, 's'), /hello/)
  assert.equal(store.context('codex', cwd, 's'), '')
  app.api('pause', { id: group.id, paused: true })
  assert.throws(() => call('codex', 'peers'))
  assert.equal(store.context('claude', cwd, 's'), '')
  app.api('pause', { id: group.id, paused: false })
  assert.equal(call('codex', 'inbox').messages.length, 1)
  app.configure(group, true)
  assert.throws(() => call('claude', 'search'))
  assert.equal(store.list().total, 1)
  assert.equal(store.all('SELECT * FROM mail').length, 0)
  await settled()
})
test('historical messages are filtered, deduplicated, forgettable and limited to chosen directories', async (t) => {
  const { app, cwd, home, other, store, options, settled } = environment(t)
  const path = join(home, '.claude', 'projects', 'demo')
  mkdirSync(path, { recursive: true })
  const line = (dir, text) =>
    JSON.stringify({
      type: 'assistant',
      cwd: dir,
      timestamp: new Date(Date.now() - 640000).toISOString(),
      message: { role: 'assistant', content: text },
      sessionId: 'a',
    }) + '\n'
  writeFileSync(
    join(path, 'test.jsonl'),
    line(cwd, 'apple') + line(cwd, 'pear') + line(other, 'lime') + line(cwd, 'apple'),
  )
  const { group } = app.configure({ ...options, scope: 'custom', roots: [cwd] })
  await settled()
  assert.equal(store.list().total, 2)
  assert.equal(store.context('codex', other, 's'), '')
  const { items } = app.api('list', { query: 'APPLE' })
  app.api('forget', { id: items[0].id })
  await app.scan(true)
  assert.equal(store.list().total, 1)
  assert.match(store.context('codex', join(cwd, 'src'), 's'), /pear/)
  app.configure({ ...group, scope: 'global' })
  await settled()
  assert.match(store.context('codex', other, 's'), /pear/)
  assert.match(store.context('codex', cwd, 's'), /lime/)
  app.configure({ ...group, scope: 'project', history: false })
  await settled()
  assert.equal(store.list().total, 0)
  assert.equal(project(join(cwd, 'src')), project(cwd))
})
test('off switches restrict imports and injection, with rollback on malformed client configuration', async (t) => {
  const { app, cwd, home, store, options, settled } = environment(t)
  mkdirSync(join(home, '.claude'))
  const config = join(home, '.claude', 'settings.json')
  writeFileSync(config, '{malformed')
  assert.throws(() => app.configure(options))
  assert.equal(store.groups().length, 0)
  assert.equal(readFileSync(config, 'utf8'), '{malformed')
  const rollback = join(home, '.codex/hooks.json')
  assert.ok(!existsSync(rollback) || !readFileSync(rollback, 'utf8').includes('main.mjs'))
  writeFileSync(config, '{}')
  const { group } = app.configure({ ...options, inject: false, history: false, live: false })
  await settled()
  assert.equal(
    store.record(group, {
      cwd,
      agent: 'claude',
      role: 'assistant',
      session: 's',
      at: Date.now(),
      text: 'no',
    }),
    false,
  )
  app.api('note', { agent: 'claude', cwd, text: 'manual' })
  assert.equal(store.context('codex', cwd, 's'), '')
  assert.equal(clean('[CoAgent:memory] repeated'), '')
  assert.doesNotMatch(clean('token=private\napi_key: test\nBearer tokenexample'), /private|test|tokenexample/)
  assert.throws(() => groupConfig({ ...options, scope: 'custom', roots: ['relative'] }, []))
})
test('a transient SQLite lock during task maintenance leaves the desktop available', async (t) => {
  const { home, data } = environment(t)
  const server = await serve(data, home)
  try {
    const app = server.service
    const original = app.desk.prune
    const url = new URL(server.url)
    const probe = () =>
      fetch(url.origin + '/api/deskStatus', {
        method: 'POST',
        body: '{}',
        headers: { authorization: 'Bearer ' + url.hash.slice(7), 'content-type': 'application/json' },
      })
    app.desk.prune = () => {
      throw Object.assign(Error('locked'), { code: 'ERR_SQLITE_ERROR', errcode: 5 })
    }
    await app.scan()
    assert.match(app.sync.issues.join(''), /下次扫描/)
    assert.equal((await probe()).status, 503)
    app.desk.prune = original
    await app.scan()
    assert.deepEqual(app.sync.issues, [])
    assert.equal((await probe()).status, 200)
  } finally {
    server.close()
  }
})

test('local management APIs require per-launch authorization, origin and host', async (t) => {
  const { home, data } = environment(t)
  const server = await serve(data, home)
  try {
    const url = new URL(server.url),
      token = url.hash.slice(7),
      path = url.origin + '/api/state'
    const request = (headers) =>
      fetch(path, { method: 'POST', body: '{}', headers: { 'content-type': 'application/json', ...headers } })
    assert.equal((await request({})).status, 403)
    assert.equal(
      (await request({ authorization: 'Bearer ' + token, origin: 'https://other.invalid' })).status,
      403,
    )
    const res = await request({ authorization: 'Bearer ' + token, origin: url.origin })
    assert.equal(res.status, 200)
    assert.equal((await res.json()).groups.length, 0)
    assert.equal((await fetch(url.origin + '/backend/store.mjs')).status, 404)
  } finally {
    server.close()
  }
})

test(
  'disconnecting a folder request cancels only that dialog and leaves the desk responsive',
  { timeout: 10000 },
  async (t) => {
    const { home, data } = environment(t)
    const server = await serve(data, home)
    try {
      const url = new URL(server.url)
      const controller = new AbortController()
      const opened = Promise.withResolvers()
      const cancelled = Promise.withResolvers()
      const original = server.service.api.bind(server.service)
      server.service.api = async (action, body, signal) => {
        if (action !== 'chooseFolder') {
          assert.equal(signal, undefined)
          return original(action, body)
        }
        signal.addEventListener('abort', () => cancelled.resolve(), { once: true })
        opened.resolve()
        await cancelled.promise
        return { path: '' }
      }
      const request = (action, signal) =>
        fetch(url.origin + '/api/' + action, {
          method: 'POST',
          headers: { authorization: 'Bearer ' + url.hash.slice(7), 'content-type': 'application/json' },
          body: '{}',
          signal,
        })
      const pending = assert.rejects(request('chooseFolder', controller.signal), { name: 'AbortError' })
      await opened.promise
      assert.deepEqual((await (await request('deskList')).json()).jobs, [])
      controller.abort()
      await Promise.all([pending, cancelled.promise])
      assert.equal((await request('deskList')).status, 200)
    } finally {
      server.close()
    }
  },
)

test('Claude native project notes are shared, refreshed without accumulation and revoked with history', async (t) => {
  const { app, options, home, cwd, store, settled } = environment(t)
  const folder = join(home, '.claude', 'projects', 'demo')
  const memory = join(folder, 'memory', 'MEMORY.md')
  mkdirSync(dirname(memory), { recursive: true })
  writeFileSync(
    join(folder, 'example.jsonl'),
    JSON.stringify({
      type: 'user',
      sessionId: 'example',
      cwd,
      message: { role: 'user', content: 'task-orchid-settings' },
      timestamp: new Date().toISOString(),
    }) + '\n',
  )
  writeFileSync(memory, 'Prefer local snapshots in March.')
  const { group } = app.configure(options)
  await settled()
  assert.deepEqual(app.sync.issues, [])
  assert.equal(store.list().total, 2)
  const text = store.context('codex', cwd, 'test')
  assert.match(text, /local snapshots/)
  assert.match(text, /task-orchid-settings/)
  writeFileSync(memory, 'Switch to quarterly review.')
  await app.scan(true)
  assert.equal(store.list().total, 2)
  assert.equal(store.list({ query: 'snapshots' }).total, 0)
  assert.match(store.context('codex', cwd, 'test'), /quarterly review/)
  app.configure({ ...group, history: false })
  await settled()
  assert.equal(store.list({ query: 'quarterly' }).total, 0)
})
