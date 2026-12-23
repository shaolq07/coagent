import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { groupConfig, Store } from '../backend/store.mjs'

function setup(t) {
  const home = mkdtempSync(join(tmpdir(), 'coagent-scope-'))
  const root = join(home, 'project'),
    child = join(root, 'child'),
    deep = join(child, 'src'),
    sibling = join(root, 'sibling')
  for (const path of [deep, sibling]) mkdirSync(path, { recursive: true })
  const app = { store: new Store(home) }
  t.after(() => {
    app.store.close()
    if (dirname(home) === resolve(tmpdir())) rmSync(home, { recursive: true, force: true, maxRetries: 4 })
  })
  const group = groupConfig(
    {
      name: 'test',
      scope: 'custom',
      roots: [root],
      members: ['claude', 'codex'],
      live: true,
      inject: true,
      history: true,
    },
    [],
  )
  app.store.save(group)
  const split = groupConfig({ ...group, roots: [root, child] }, [group])
  const search = (cwd) => app.store.tool('codex', cwd, 'coagent_search').items.map((r) => r.body)
  const inbox = (cwd) => app.store.tool('codex', cwd, 'coagent_inbox').messages.map((m) => m.body)
  const preview = (cwd) => app.store.context('codex', cwd, 'preview', { preview: true })
  const row = {
    agent: 'claude',
    cwd: deep,
    session: 'a',
    role: 'user',
    text: 'child question',
    at: Date.now(),
  }
  const send = (cwd) => app.store.tool('claude', cwd, 'coagent_send', { to: 'codex', text: 'child message' })
  return { app, home, group, split, deep, sibling, row, send, search, inbox, preview }
}

test('splitting nested roots preserves notes, pins and mail in their original working directory', (t) => {
  const {
    app: { store },
    group,
    split,
    deep,
    sibling,
    row,
    send,
    search,
    inbox,
    preview,
  } = setup(t)
  store.record(group, row)
  store.tool('claude', deep, 'coagent_remember', { text: 'child note' })
  store.run('UPDATE memory SET pinned=1 WHERE role=?', 'note')
  store.record(group, { ...row, cwd: sibling, text: 'sibling question' })
  send(deep)
  assert.match(preview(sibling), /child note/)
  store.tx(() => store.save(split))
  assert.deepEqual(search(sibling), ['sibling question'])
  assert.doesNotMatch(preview(sibling), /child/)
  assert.deepEqual(inbox(sibling), [])
  assert.deepEqual(search(deep), ['child note', 'child question'])
  assert.match(preview(deep), /child message/)
  assert.doesNotMatch(preview(deep), /sibling/)
  assert.deepEqual(inbox(deep), ['child message'])
  assert.equal(store.record(split, row, 'history'), false)
  assert.equal(store.list({ pinned: true }).items[0].body, 'child note')
  store.tx(() => store.save(group))
  assert.equal(store.list().total, 3)
  assert.match(preview(sibling), /child note/)
})

test('v0.2 migration retains ambiguous notes locally but withholds them from nested scopes until verified', (t) => {
  const { app, home, group, split, deep, sibling, row, send, search, inbox, preview } = setup(t)
  app.store.record(group, { ...row, cwd: sibling, text: 'sibling question' }, 'history')
  app.store.record(group, { ...row, role: 'note', text: 'old note' }, 'manual')
  send(deep)
  app.store.db.exec('ALTER TABLE memory DROP COLUMN cwd; ALTER TABLE mail DROP COLUMN cwd')
  app.store.close()
  app.store = new Store(home)
  assert.match(preview(sibling), /old note/)
  app.store.tx(() => app.store.save(split))
  assert.equal(app.store.list().total, 2)
  assert.equal(app.store.one('SELECT count(*) AS n FROM mail').n, 1)
  for (const cwd of [deep, sibling]) {
    assert.equal(preview(cwd), '')
    assert.deepEqual(search(cwd), [])
    assert.deepEqual(inbox(cwd), [])
  }
  assert.equal(app.store.record(split, { ...row, cwd: sibling, text: 'sibling question' }, 'history'), false)
  assert.deepEqual(search(sibling), ['sibling question'])
  assert.deepEqual(search(deep), [])
  assert.equal(app.store.list({ query: 'old note' }).total, 1)
})
