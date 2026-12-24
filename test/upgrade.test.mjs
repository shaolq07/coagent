import assert from 'node:assert/strict'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { Service } from '../backend/service.mjs'
import { agents } from '../backend/store.mjs'

function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'CoAgent 升级 '))
  const app = new Service(join(home, 'db'), home)
  t.after(() => {
    app.close()
    assert.equal(dirname(resolve(home)), resolve(tmpdir()))
    rmSync(home, { recursive: true, force: true, maxRetries: 4 })
  })
  for (const id of ['cursor', 'opencode', 'qwen']) app.api('addClient', { id })
  const config = { members: ['codex', 'claude'], scope: 'project', name: 'Original', inject: true }
  const codex = join(home, '.codex/hooks.json')
  const claude = join(home, '.claude/settings.json')
  mkdirSync(dirname(codex))
  writeFileSync(codex, '\uFEFF{\r\n// personal settings\r\n"favorite":true\r\n}\r\n')
  const command = app.command.bind(app)
  const move = (version) => {
    app.command = (id) => command(id).replace('main.mjs', version + '/main.mjs')
  }
  move('v01')
  return { app, home, config, codex, claude, move }
}

test('moving the launcher and encountering a damaged late client never touches the old hooks', (t) => {
  const { app, home, config, codex, claude, move } = fixture(t)
  const { group } = app.configure(config)
  const before = readFileSync(codex, 'utf8')
  const files = readdirSync(dirname(codex))
  assert.match(before, /v01/)
  move('v02')
  writeFileSync(claude, '{damaged')
  const update = { ...group, members: [...group.members, 'qwen'] }
  for (const action of ['plan', 'save']) assert.throws(() => app.api(action, update), /Claude Code/)
  assert.equal(readFileSync(codex, 'utf8'), before)
  assert.deepEqual(readdirSync(dirname(codex)), files)
  assert.equal(readFileSync(claude, 'utf8'), '{damaged')
  assert.equal(existsSync(join(home, '.qwen')), false)
  assert.deepEqual(app.store.groups()[0].members, config.members)
})

test(
  'unwritable native files block writes to earlier clients before installation',
  {
    skip: process.getuid?.() === 0,
  },
  (t) => {
    const { app, config, codex, claude } = fixture(t)
    mkdirSync(dirname(claude))
    writeFileSync(claude, '{}')
    chmodSync(claude, 0o444)
    try {
      assert.throws(() => app.configure(config), /Claude Code/)
      assert.deepEqual(readdirSync(dirname(codex)), ['hooks.json'])
    } finally {
      chmodSync(claude, 0o600)
    }
  },
)

test('a database failure restores all six native clients byte for byte and a retry upgrades them', (t) => {
  const { app, config, move } = fixture(t)
  const { group } = app.configure({ ...config, members: agents })
  move('v02')
  const { paths } = app.api('plan', group)
  assert.equal(paths.length, 7)
  const previous = paths.map((path) => readFileSync(path))
  const save = t.mock.method(app.store, 'save', () => {
    throw Error('disk full')
  })
  assert.throws(() => app.configure({ ...group, name: 'Updated' }), /disk full/)
  assert.equal(app.store.groups()[0].name, 'Original')
  assert.deepEqual(
    paths.map((path) => readFileSync(path)),
    previous,
  )
  save.mock.restore()
  app.configure(group)
  for (const path of paths.filter((p) => !p.endsWith('.yml'))) {
    const text = readFileSync(path, 'utf8')
    assert.match(text, /v02/)
    assert.doesNotMatch(text, /v01/)
  }
})

test('a concurrent edit after preflight aborts the upgrade and restores earlier files', (t) => {
  const { app, config, codex, claude, move } = fixture(t)
  const { group } = app.configure(config)
  const original = readFileSync(codex)
  move('v02')
  const command = app.command
  t.mock.method(app, 'command', (id) => {
    if (id === 'dsh') writeFileSync(claude, '{"concurrent":true}')
    return command(id)
  })
  assert.throws(() => app.configure({ ...group, members: [...group.members, 'dsh'] }), /其他程序/)
  assert.deepEqual(readFileSync(codex), original)
  assert.equal(readFileSync(claude, 'utf8'), '{"concurrent":true}')
})

test('rollback preserves a concurrent edit and removes only newly created files including the DSH patch', (t) => {
  const { app, config, codex, claude, move } = fixture(t)
  const { group } = app.configure(config)
  const originalClaude = readFileSync(claude)
  move('v02')
  const update = { ...group, members: [...config.members, 'dsh', 'qwen'] }
  const added = app.api('plan', update).paths.filter((path) => !existsSync(path))
  assert.equal(added.length, 3)
  t.mock.method(app.store, 'save', () => {
    writeFileSync(codex, '{"concurrent":true}')
    throw Error('disk full')
  })
  assert.throws(() => app.configure(update), /disk full.*hooks\.json/)
  assert.equal(readFileSync(codex, 'utf8'), '{"concurrent":true}')
  assert.deepEqual(readFileSync(claude), originalClaude)
  for (const path of added) assert.ok(!existsSync(path))
})
