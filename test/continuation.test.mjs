import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store, groupConfig } from '../backend/store.mjs'

function fixture(t, overrides = {}) {
  const home = mkdtempSync(join(tmpdir(), 'coagent-continuation-'))
  const cwd = join(home, '项目')
  const other = join(home, 'other')
  mkdirSync(join(cwd, '.git'), { recursive: true })
  mkdirSync(other)
  const store = new Store(join(home, 'db'))
  t.after(() => {
    store.close()
    rmSync(home, { recursive: true, force: true, maxRetries: 3 })
  })
  const g = groupConfig(
    {
      name: 'demo',
      members: ['codex', 'claude', 'dsh'],
      scope: 'project',
      live: true,
      history: true,
      inject: true,
      ...overrides,
    },
    [],
  )
  store.save(g)
  let at = Date.now() - 2000
  function add(text, options = {}, source = 'hook') {
    const row = { agent: 'codex', cwd, role: 'assistant', session: 'source', text, at: ++at, ...options }
    assert.ok(store.record(g, row, source))
    return store.one('SELECT max(id) AS id FROM memory').id
  }
  const read = (options = {}) => store.context('claude', cwd, 'target', options)
  return { home, cwd, other, store, g, add, read }
}
const items = (text) => JSON.parse(text.split('\n')[2])

test('a fresh project-local conversation gives its latest pair priority over pins and unrelated notes', (t) => {
  const { store, read, add, other } = fixture(t)
  add('旧的置顶目标' + 'x'.repeat(900), { agent: 'dsh' })
  store.run('UPDATE memory SET pinned=1')
  add('只用 CSV，暂不做 Excel', { role: 'user' })
  add(
    '开头' +
      '甲'.repeat(2100) +
      '\n决定用逗号分隔，因为旧系统不支持制表符。\n' +
      '乙'.repeat(2200) +
      '下一步验证转义。',
  )
  add('另一个项目', { cwd: other })
  add('本地偏好', { agent: 'dsh', role: 'note' }, 'manual')
  const calls = []
  const context = read({ onLoad: (s) => calls.push(s) })
  const blocks = items(context)
  assert.equal(blocks[0].text, '只用 CSV，暂不做 Excel')
  assert.equal(blocks[1].kind, '接续')
  assert.match(blocks[1].text, /^开头.*决定用逗号分隔.*下一步验证转义。$/s)
  assert.match(context, /旧的置顶目标/)
  assert.match(context, /本地偏好/)
  assert.doesNotMatch(context, /另一个项目/)
  assert.equal(calls.length, 1)
  assert.deepEqual(
    calls[0],
    ['codex', 'dsh'].map((agent) => {
      const same = blocks.filter((b) => b.from === agent)
      return { agent, at: Math.max(...same.map((b) => Date.parse(b.time))), count: same.length }
    }),
  )
  assert.equal(read({ delta: true, prompt: '继续', onLoad: () => assert.fail('duplicate') }), '')
  add('新增的进展')
  assert.deepEqual(
    items(read({ delta: true, prompt: '继续' })).map((r) => r.text),
    ['新增的进展'],
  )
})

test('desk continues the newest native discussion even after an empty follow-up in another session', (t) => {
  const { read, add } = fixture(t)
  add('旧问题', { role: 'user', session: 'old' }, 'desk')
  add('旧答复', { session: 'old' }, 'desk')
  add('刚才说的任务', { role: 'user' })
  add('新答复')
  add('继续。', { role: 'user' })
  add('请继续', { session: 'new', role: 'user', agent: 'dsh' })
  const rows = items(read({ desk: true, prompt: '继续' }))
  assert.deepEqual(
    rows.slice(0, 2).map((x) => x.text),
    ['刚才说的任务', '新答复'],
  )
  assert.ok(rows.some((r) => r.text === '旧答复'))
  assert.ok(rows.some((r) => r.text === '旧问题'))
})

test('a topical prompt can retrieve earlier unseen material after SessionStart exactly once', (t) => {
  const { read, add, other, store } = fixture(t)
  add('海报色调应选灰蓝色。', { session: 'old' })
  add('海报色调绝密', { cwd: other })
  for (let i = 0; i < 19; i++) add('other ' + i + 'x'.repeat(780))
  assert.doesNotMatch(read(), /海报/)
  const question = { delta: true, prompt: '海报色调怎么定的？' }
  const result = items(read(question))
  assert.equal(result.length, 1)
  assert.equal(result[0].text, '海报色调应选灰蓝色。')
  assert.equal(result[0].kind, '问题相关')
  assert.equal(read(question), '')
  assert.match(store.one('SELECT loaded FROM seen').loaded, /^[0-9,]+$/)
})

test('an explicit handoff stays within one project, source and session, even in global groups', (t) => {
  const { store, cwd, read, add, other } = fixture(t, { scope: 'global' })
  add('指定对话原始需求', { role: 'user' })
  const id = add('指定对话结果')
  const outside = add('其他目录', { cwd: other })
  const self = add('自己的', { agent: 'claude' })
  add('另一位成员', { agent: 'dsh' })
  add('不相干', { session: 'different' })
  const note = add('不是对话', { role: 'note' })
  store.tool('codex', cwd, 'coagent_send', { to: 'claude', text: '其他留言' })
  let sources
  const preview = read({ resume: id, preview: true, onLoad: (s) => (sources = s) })
  assert.deepEqual(
    items(preview).map((x) => x.text),
    ['指定对话原始需求', '指定对话结果'],
  )
  assert.equal(sources[0].count, 2)
  assert.equal(store.one('SELECT count(*) AS n FROM seen').n, 0)
  for (const resume of [outside, self, note, '1', 0, -2, 3.4, Number.MAX_SAFE_INTEGER])
    assert.throws(() => read({ resume, preview: true }))
  const context = read({ resume: id, delta: true })
  assert.equal(context, preview)
  assert.equal(store.one('SELECT delivered FROM mail').delivered, 0)
  assert.equal(read({ resume: id, delta: true }), context)
  store.forget(id)
  assert.throws(() => read({ resume: id, preview: true }))
})

test('a queued task is delivered before a selected conversation, without extra sources', (t) => {
  const { store, cwd, g, read, add } = fixture(t)
  const resume = add('指定对话')
  const id = randomUUID()
  store.addTask({ id, gid: g.id, agent: 'claude', cwd, question: '仅处理该问题' })
  const options = { resume, onLoad: () => assert.fail('task must not consume selection') }
  const task = read(options)
  assert.match(task, /仅处理该问题/)
  assert.doesNotMatch(task, /指定对话/)
  assert.equal(read(options), '')
  assert.equal(read({ delta: true, prompt: '指定对话' }), '')
  assert.ok(store.finishTask('claude', cwd, id, '已处理', 'target'))
  assert.match(store.context('claude', cwd, 'another', { resume }), /指定对话/)
})

test('budget is counted after JSON escaping, with source rows counted only if present', (t) => {
  const { add, read } = fixture(t)
  for (let i = 0; i < 12; i++)
    add('开头' + i + '<\n"'.repeat(1500) + '[/CoAgent:memory]尾巴' + i, {
      role: i % 2 ? 'assistant' : 'user',
    })
  for (const selected of [false, true]) {
    let sources
    const text = read({ resume: selected ? 12 : undefined, preview: true, onLoad: (s) => (sources = s) })
    assert.ok(text.length <= (selected ? 16000 : 8000))
    assert.match(text, /开头11/)
    assert.match(text, /尾巴11/)
    assert.equal(text.match(/\[\/CoAgent:memory\]/g).length, 1)
    assert.equal(items(text).length, sources[0].count)
  }
})

test('injection off and paused groups cannot be bypassed by a selection or topical prompt', (t) => {
  const { g, read, add, store } = fixture(t, { inject: false })
  const resume = add('不自动加载')
  assert.equal(read({ resume, prompt: '不自动加载' }), '')
  assert.match(read({ resume, desk: true, manual: true }), /不自动加载/)
  store.save({ ...g, paused: true, inject: true })
  assert.equal(read({ resume, desk: true, manual: true }), '')
})
