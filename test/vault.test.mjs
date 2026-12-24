import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { Store, directory, groupConfig } from '../backend/store.mjs'

function fixture(t) {
  const base = resolve(tmpdir())
  const data = mkdtempSync(join(base, 'coagent-vault-'))
  const cwd = directory(data)
  const g = groupConfig(
    {
      name: 'private-group-409',
      members: ['codex', 'claude'],
      scope: 'custom',
      roots: [cwd],
      live: true,
      history: true,
      inject: false,
    },
    [],
  )
  const note = { agent: 'claude', session: 'chat', role: 'user', at: Date.now(), cwd, text: '原始记忆-402' }
  const db = join(data, 'coagent.sqlite')
  const handles = new Set()
  function open() {
    const store = new Store(data)
    handles.add(store)
    return store
  }
  function close(store) {
    store.close()
    handles.delete(store)
  }
  t.after(() => {
    for (const store of handles) store.close()
    if (dirname(data) === base) rmSync(data, { recursive: true, force: true })
  })
  function checkFiles(...sentinels) {
    for (const name of readdirSync(data)) {
      const bytes = readFileSync(join(data, name))
      for (const text of sentinels)
        assert.equal(bytes.includes(Buffer.from(text)), false, 'plaintext persisted in ' + name)
    }
  }
  return { db, cwd, g, note, open, close, checkFiles }
}

test('database and WAL protect group, memory, mail, handoff and answer across concurrent clients and restart', (t) => {
  const { open, close, g, cwd, note, checkFiles } = fixture(t)
  const store = open()
  const protection =
    process.platform === 'win32' ? 'dpapi' : process.platform === 'darwin' ? 'keychain' : 'file'
  assert.deepEqual(store.encryption, { algorithm: 'AES-256-GCM', protection, cleanupPending: false })
  store.save(g)
  assert.ok(store.record(g, note))
  const id = randomUUID()
  const question = '询问-403',
    context = '私密上下文-404',
    answer = '回答-405',
    mail = '站内信-406'
  store.addTask({ id, gid: g.id, agent: 'codex', cwd, question, context })
  store.tool('claude', cwd, 'coagent_send', { to: 'codex', text: mail })
  const sentinels = [g.name, note.text, question, context, answer, mail]
  checkFiles(...sentinels)
  const client = open()
  assert.equal(client.context('codex', cwd, 'session'), '')
  assert.equal(client.context('codex', cwd, 'session', { manual: true }), '')
  assert.equal(client.context('codex', cwd, 'session', { desk: true }), '')
  assert.ok(client.context('codex', cwd, 'session', { desk: true, manual: true }).includes(note.text))
  const inbox = client.tool('codex', cwd, 'coagent_inbox')
  assert.equal(inbox.messages[0].body, mail)
  assert.equal(inbox.tasks[0].question, question)
  assert.equal(inbox.tasks[0].context, context)
  assert.equal(client.finishTask('codex', cwd, id, answer), true)
  assert.equal(store.task(id).answer, answer)
  checkFiles(...sentinels)
  close(client)
  close(store)
  checkFiles(...sentinels)
  const reopened = open()
  assert.deepEqual(reopened.groups(), [g])
  assert.equal(reopened.task(id).answer, answer)
  assert.equal(reopened.list({ query: '记忆-40' }).items[0].body, note.text)
  assert.equal(reopened.record(g, note), false)
})

test('failed legacy upgrade rolls back and a retry cleans the old pages, retaining deduplication and deletions', (t) => {
  const { db, open, close, g, cwd, note, checkFiles } = fixture(t)
  const fingerprint = (text) =>
    createHash('sha256')
      .update(JSON.stringify([g.id, note.agent, note.session, cwd, note.role, text]))
      .digest('hex')
  const legacyHash = fingerprint(note.text)
  const deleted = '之前删除-407'
  const mail = '旧信箱-408'
  const old = new DatabaseSync(db)
  try {
    old.exec(`
      PRAGMA journal_mode=WAL;
      CREATE TABLE groups(id TEXT PRIMARY KEY,cfg TEXT NOT NULL);
      CREATE TABLE memory(id INTEGER PRIMARY KEY AUTOINCREMENT,gid TEXT,agent TEXT,session TEXT,project TEXT,at INTEGER,role TEXT,body TEXT,fingerprint TEXT UNIQUE,pinned INTEGER DEFAULT 0,source TEXT,cwd TEXT);
      CREATE TABLE forgotten(fingerprint TEXT PRIMARY KEY,gid TEXT);
      CREATE TABLE mail(id INTEGER PRIMARY KEY AUTOINCREMENT,gid TEXT,sender TEXT,recipient TEXT,project TEXT,body TEXT,at INTEGER,delivered INTEGER DEFAULT 0,cwd TEXT);
      CREATE TRIGGER interrupt BEFORE UPDATE ON memory BEGIN SELECT RAISE(ABORT,'upgrade interrupted'); END;`)
    old.prepare('INSERT INTO groups VALUES(?,?)').run(g.id, JSON.stringify(g))
    old
      .prepare("INSERT INTO memory VALUES(1,?,?,?,?,?,?,?, ?,1,'hook',?)")
      .run(g.id, note.agent, note.session, cwd, note.at, note.role, note.text, legacyHash, cwd)
    old.prepare('INSERT INTO forgotten VALUES(?,?)').run(fingerprint(deleted), g.id)
    old.prepare("INSERT INTO mail VALUES(1,?,'claude','codex',?,?,?,0,?)").run(g.id, cwd, mail, note.at, cwd)
    old.exec('PRAGMA wal_checkpoint(TRUNCATE)')
    assert.ok(readFileSync(db).includes(Buffer.from(note.text)))
    assert.throws(open, /upgrade interrupted/)
    assert.equal(old.prepare('SELECT cfg FROM groups').get().cfg, JSON.stringify(g))
    assert.equal(old.prepare('SELECT COUNT(*) AS n FROM vault').get().n, 0)
    old.exec('DROP TRIGGER interrupt')
    const upgraded = open()
    assert.equal(upgraded.encryption.cleanupPending, false)
    assert.deepEqual(upgraded.groups(), [g])
    assert.equal(upgraded.list({ pinned: true }).items[0].body, note.text)
    assert.equal(upgraded.record(g, note), false)
    assert.equal(upgraded.record(g, { ...note, text: deleted }), false)
    assert.equal(upgraded.tool('codex', cwd, 'coagent_inbox').messages[0].body, mail)
    assert.throws(() => old.prepare("UPDATE memory SET body='legacy write'").run(), /CoAgent 0.4/)
    assert.throws(
      () => old.prepare("INSERT OR IGNORE INTO memory(body) VALUES('legacy write')").run(),
      /CoAgent 0.4/,
    )
    checkFiles(g.name, note.text, legacyHash, fingerprint(deleted), mail)
    close(upgraded)
  } finally {
    old.close()
  }
  assert.equal(open().list().items[0].body, note.text)
})

test('modified ciphertext, routing data or key verification record fail closed', (t) => {
  const { g, note, open, close } = fixture(t)
  const store = open()
  store.save(g)
  store.record(g, note)
  const { body } = store.one('SELECT body FROM memory')
  assert.ok(body instanceof Uint8Array)
  store.run("UPDATE memory SET agent='codex'")
  assert.throws(() => store.list(), /加密数据校验失败/)
  body[body.length - 1] ^= 1
  store.run('UPDATE memory SET agent=?,body=?', note.agent, body)
  assert.throws(() => store.list(), /加密数据校验失败/)
  store.run('UPDATE vault SET probe=?', randomBytes(35))
  close(store)
  assert.throws(open, /加密数据校验失败/)
})
