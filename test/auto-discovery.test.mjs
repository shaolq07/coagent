import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { discover, discoverAsync } from '../backend/registry.mjs'
import { serve } from '../backend/server.mjs'
import { Service } from '../backend/service.mjs'
import { groupConfig, Store } from '../backend/store.mjs'

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'CoAgent 自动发现 '))
  const data = join(root, 'db')
  const home = join(root, 'home')
  mkdirSync(home)
  let app
  function start() {
    app?.close()
    app = new Service(data, home)
    return app
  }
  function write(relative, value = 'not executable') {
    const path = join(home, relative)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, value)
    return path
  }
  t.after(() => {
    if (app && !app.closed) app.close()
    assert.equal(dirname(resolve(root)), resolve(tmpdir()))
    rmSync(root, { recursive: true, force: true, maxRetries: 5 })
  })
  return { data, home, write, start }
}
const changes = (app) => app.store.one('SELECT total_changes() AS n').n
const ids = (clients) =>
  clients
    .filter((c) => c.present)
    .map((c) => c.id)
    .sort()
const group = { name: '原互联组', members: ['codex', 'claude'], scope: 'project' }

test('first launch and upgrade establish a quiet installation baseline without activating anything', async (t) => {
  const { data, home, write, start } = fixture(t)
  const previous = new Store(data)
  const saved = groupConfig(group, [])
  previous.save(saved)
  previous.close()
  write('.local/bin/codex.exe')
  write('AppData/Local/Programs/cursor/Cursor.exe')
  write('.vscode/extensions/github.copilot-chat-1.2.3/package.json', '{}')
  write('.kimi-code/config.toml', '')
  const files = readdirSync(home, { recursive: true })
  const app = start()
  const state = app.state()
  assert.deepEqual(state.groups, [saved])
  assert.deepEqual(state.newIds, [])
  assert.deepEqual(ids(state.clients), ['codex', 'copilot', 'cursor'])
  assert.equal(state.clients.find((c) => c.id === 'kimi').detection, 'profile')
  const before = changes(app)
  assert.deepEqual(ids(app.api('catalog').items), ['copilot', 'cursor'])
  assert.deepEqual(await discoverAsync(home), discover(home))
  await app.refreshDiscovery()
  assert.equal(changes(app), before)
  assert.deepEqual(readdirSync(home, { recursive: true }), files)
  assert.deepEqual(app.store.all('SELECT * FROM clients'), [])
  write('.local/bin/claude.exe')
  await app.refreshDiscovery()
  assert.deepEqual(app.state().newIds, [])
  assert.deepEqual(app.state().groups, [saved])
})

test('the independent server timer sees new installations and profile upgrades without a history scan', async (t) => {
  const { data, home, write } = fixture(t)
  const settings = write('.kimi-code/config.toml', 'unchanged')
  const server = await serve(data, home, { discoveryInterval: 25 })
  try {
    const app = server.service
    assert.deepEqual(ids(app.state().clients), [])
    const history = t.mock.method(app, 'scan')
    app.sync.running = true
    write('.cargo/bin/kimi.exe')
    write('AppData/Local/Programs/cursor/Cursor.exe')
    write('.local/bin/codex.exe')
    write('.qwen/settings.json', '{}')
    const files = readdirSync(home, { recursive: true })
    await t.waitFor(() => assert.deepEqual(app.state().newIds.sort(), ['codex', 'cursor', 'kimi']), {
      timeout: 5000,
      interval: 40,
    })
    assert.equal(history.mock.callCount(), 0)
    assert.deepEqual(app.state().groups, [])
    assert.equal(readFileSync(settings, 'utf8'), 'unchanged')
    assert.deepEqual(readdirSync(home, { recursive: true }), files)
    assert.deepEqual(app.store.all('SELECT * FROM clients'), [])
  } finally {
    server.close()
  }
})

test('new installs while closed and pending notices survive restarts, dismiss, save and remove are respected', async (t) => {
  const { write, start } = fixture(t)
  const first = start()
  assert.deepEqual(first.state().newIds, [])
  const cli = write('.local/bin/codex.exe')
  assert.deepEqual(first.api('scan').added, ['codex'])
  write('.local/bin/claude.exe')
  write('.opencode/bin/opencode.exe')
  write('.vscode/extensions/saoudrizwan.claude-dev-1.2.3/package.json', '{}')
  const app = start()
  assert.deepEqual(app.state().newIds.sort(), ['claude', 'cline', 'codex', 'opencode'])
  assert.throws(() => app.api('dismissDiscovery', { ids: ['cline', 'not-a-preset'] }))
  assert.deepEqual(app.state().newIds.sort(), ['claude', 'cline', 'codex', 'opencode'])
  app.api('dismissDiscovery', { ids: ['cline'] })
  app.api('removeClient', { id: 'opencode' })
  assert.deepEqual(app.state().newIds.sort(), ['claude', 'codex'])
  const { group: saved } = app.api('save', group)
  assert.deepEqual(app.state().newIds, [])
  app.api('remove', saved)
  const next = start()
  assert.deepEqual(next.state().newIds, [])
  assert.deepEqual(next.state().skippedIds, ['cline'])
  assert.ok(!next.state().clients.some((c) => c.id === 'opencode'))
  rmSync(cli)
  await next.refreshDiscovery()
  assert.equal(next.state().clients.find((c) => c.id === 'codex').present, false)
  write('.local/bin/codex.exe')
  await next.refreshDiscovery()
  assert.deepEqual(next.state().newIds, ['codex'])
})

test('a background pass cannot overwrite catalog changes, overlap another pass, or publish after shutdown', async (t) => {
  const { write, start } = fixture(t)
  const app = start()
  const publish = t.mock.method(app, 'updateDiscovery')
  const pending = app.refreshDiscovery()
  const overlap = app.refreshDiscovery()
  write('.local/bin/qwen.exe')
  assert.deepEqual(ids(app.api('catalog').items), ['qwen'])
  await Promise.all([pending, overlap])
  assert.equal(publish.mock.callCount(), 1)
  assert.deepEqual(app.state().newIds, ['qwen'])
  await Promise.all([app.refreshDiscovery(), app.refreshDiscovery()])
  assert.equal(publish.mock.callCount(), 2)
  const closing = app.refreshDiscovery()
  app.close()
  await closing
  assert.equal(publish.mock.callCount(), 2)
})

test('a failed preference write rolls back the entire pass and the next refresh retries it', async (t) => {
  const { write, start } = fixture(t)
  const app = start()
  write('.local/bin/codex.exe')
  write('.local/bin/claude.exe')
  const run = app.store.run.bind(app.store)
  let writes = 0
  const locked = t.mock.method(app.store, 'run', (...args) => {
    if (++writes === 2) throw Object.assign(Error('busy'), { code: 'ERR_SQLITE_ERROR', errcode: 5 })
    return run(...args)
  })
  await assert.rejects(app.refreshDiscovery(), /busy/)
  assert.deepEqual(ids(app.state().clients), [])
  assert.deepEqual(app.state().newIds, [])
  locked.mock.restore()
  await app.refreshDiscovery()
  assert.deepEqual(app.state().newIds.sort(), ['claude', 'codex'])
})
