import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync, mkdirSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setImmediate as tick } from 'node:timers/promises'
import { Service } from '../backend/service.mjs'
import { groupConfig } from '../backend/store.mjs'

function fixture(t, settings = {}) {
  const home = mkdtempSync(join(tmpdir(), 'coagent-desk-'))
  const cwd = join(home, '中文 project')
  const outside = join(home, 'other')
  mkdirSync(cwd)
  mkdirSync(outside)
  const service = new Service(join(home, 'data'), home)
  t.after(() => {
    service.close()
    rmSync(home, { recursive: true, force: true, maxRetries: 3 })
  })
  const group = groupConfig(
    {
      name: '联调',
      members: ['codex', 'claude'],
      scope: 'custom',
      roots: [cwd],
      history: false,
      inject: true,
      live: true,
      ...settings,
    },
    [],
  )
  service.store.save(group)
  const calls = []
  const api = (action, p) => service.api(action, p)
  service.desk.find = () => ({ command: 'stub', args: [] })
  service.desk.run = (options) => {
    const call = { ...Promise.withResolvers(), ...options, stopped: false }
    calls.push(call)
    return {
      done: call.promise,
      stop: () => {
        call.stopped = true
      },
    }
  }
  const prepare = (p = {}) => {
    const opts = { agent: 'codex', cwd, question: '项目还需要哪些测试？', ...p }
    const result = api('deskPreview', opts)
    return { ...opts, path: result.cwd, gid: result.gid, context: result.context }
  }
  return { api, prepare, calls, service, cwd, outside, group }
}
test(
  'on Windows the desk requires a local drive before accessing a workspace',
  { skip: process.platform !== 'win32' },
  (t) => {
    const { api, cwd } = fixture(t)
    for (const path of ['//unavailable/share', '\\\\unavailable\\share', cwd.slice(2)]) {
      assert.throws(() => api('deskPreview', { agent: 'codex', cwd: path }), /本机上存在/)
    }
    assert.equal(
      api('deskPreview', { agent: 'codex', cwd: cwd.replaceAll('\\', '/') }).cwd,
      // Windows TEMP can use an 8.3 alias for the account name.
      realpathSync.native(cwd).toLowerCase(),
    )
  },
)

test('desk stages references without sending, returns only project context and syncs clean answers', async (t) => {
  const { api, prepare, calls, service } = fixture(t)
  assert.deepEqual(api('deskStatus').available, { claude: true, codex: true })
  const initial = prepare()
  assert.equal(calls.length, 0)
  const { id } = api('deskStart', initial)
  assert.throws(() => api('deskStart', initial), /已有任务/)
  assert.throws(() => api('deskClear'), /先停止/)
  calls[0].onProgress('正在读取项目')
  assert.equal(api('deskList').jobs[0].progress, '正在读取项目')
  calls[0].resolve('补充回归测试\ntoken=private123')
  await tick()
  assert.equal(api('deskList').jobs[0].shared, true)
  const review = prepare({ agent: 'claude', replyTo: id, question: '请复核', memory: true })
  assert.match(review.context, /补充回归测试/)
  assert.match(review.context, /CoAgent:memory/)
  assert.doesNotMatch(review.context, /private123/)
  assert.equal(calls.length, 1)
  api('deskStart', review)
  assert.ok(calls[1].prompt.includes(review.context))
  calls[1].resolve('确认建议')
  await tick()
  assert.equal(service.store.list().total, 4)
  assert.equal(prepare({ memory: false }).context, '')
  api('deskClear')
  assert.deepEqual(api('deskList').jobs, [])
  assert.throws(() => prepare({ replyTo: id }), /已失效/)
  assert.equal(service.store.list().total, 4)
  const history = api('deskHistory', { gid: initial.gid, cwd: initial.cwd })
  assert.deepEqual(
    history.items.map((row) => row.agent),
    ['claude', 'codex'],
  )
  assert.doesNotMatch(JSON.stringify(history), /private123/)
  assert.equal(history.items[1].question, initial.question)
  assert.throws(() => api('deskHistory', { gid: 'other', cwd: initial.cwd }))
  assert.throws(() => api('deskHistory', { gid: initial.gid, cwd: initial.cwd, before: -1 }))
})
test('desk rechecks current project, preview, group, allowed executable and disabled synchronization', async (t) => {
  const { api, prepare, calls, service, cwd, outside } = fixture(t, { live: false })
  assert.throws(() => prepare({ agent: 'cursor' }), /请选择/)
  assert.throws(() => prepare({ cwd: outside }), /共享范围/)
  assert.throws(() => prepare({ cwd: 'relative' }), /目录/)
  const initial = prepare({ memory: true })
  api('note', { agent: 'claude', cwd, text: 'New project information' })
  assert.throws(() => api('deskStart', initial), /已更新/)
  assert.equal(calls.length, 0)
  api('deskStart', prepare())
  calls[0].resolve('这份回答不应同步')
  await tick()
  assert.equal(service.store.list().total, 1)
  assert.equal(api('deskList').jobs[0].shared, false)
  assert.equal(api('deskHistory', initial).items.length, 0)
  service.desk.find = () => null
  assert.throws(() => api('deskStart', prepare()), /未找到/)
})
test('stop and pause revoke late results and scope changes clear temporary tasks', async (t) => {
  const { api, prepare, calls, service, group } = fixture(t)
  const { id } = api('deskStart', prepare())
  assert.throws(() => api('deskStop', { id: 'other' }))
  api('deskStop', { id })
  assert.ok(calls[0].stopped)
  api('deskStart', prepare())
  calls[0].resolve('过期')
  await tick()
  assert.equal(api('deskList').jobs[0].state, 'stopped')
  api('pause', { id: group.id, paused: true })
  assert.ok(calls[1].stopped)
  calls[1].resolve('已暂停')
  await tick()
  assert.throws(() => prepare(), /启用/)
  assert.equal(service.store.list().total, 0)
  assert.deepEqual(api('deskList').jobs, [])
})
test('desk memory needs a per-send opt-in even with automatic loading enabled', (t) => {
  const { api, prepare, cwd } = fixture(t)
  api('note', { agent: 'claude', cwd, text: 'Explicitly requested' })
  for (const memory of [undefined, false, 'true', 1, null]) assert.equal(prepare({ memory }).context, '')
  const selected = prepare({ memory: true })
  assert.match(selected.context, /Explicitly requested/)
  assert.throws(() => api('deskStart', { ...selected, memory: false }), /已更新/)
  assert.equal(prepare().context, '')
})
test('disabling context stops implicit sharing and quotations cannot cross projects', async (t) => {
  const { api, prepare, calls, cwd, outside } = fixture(t, { scope: 'project', inject: false })
  api('note', { agent: 'claude', cwd, text: 'Do not inject' })
  assert.match(prepare({ memory: true }).context, /Do not inject/)
  const input = prepare()
  assert.equal(input.context, '')
  const { id } = api('deskStart', input)
  calls[0].resolve('本地回答')
  await tick()
  assert.throws(() => prepare({ cwd: outside, replyTo: id }), /已失效/)
  const p = prepare({ agent: 'claude', replyTo: id })
  assert.match(p.context, /本地回答/)
  assert.doesNotMatch(p.context, /Do not inject/)
  api('deskStart', p)
  calls[1].reject(Error('登录失效 token=secret'))
  await tick()
  assert.equal(api('deskList').jobs[1].state, 'error')
  assert.doesNotMatch(api('deskList').jobs[1].progress, /secret/)
})
test('adding clients as a batch is atomic on failure', (t) => {
  const { api } = fixture(t)
  assert.throws(() => api('addClients', { ids: ['gemini', 'unsupported'] }))
  assert.ok(!api('state').clients.some((c) => c.id === 'gemini'))
  assert.equal(api('addClients', { ids: ['gemini', 'qwen'] }).items.length, 2)
})

test('a shared project can alternate direct replies and targeted handoffs across three members', async (t) => {
  const { api, prepare, calls, service, cwd, outside, group } = fixture(t, {
    scope: 'global',
    members: ['claude', 'cursor', 'codex'],
  })
  const store = service.store
  const direct = api('deskStart', prepare({ agent: 'claude', question: '确定接口格式' }))
  assert.equal(calls[0].agent, 'claude')
  calls[0].resolve('保留 CSV 标题')
  await tick()
  const turn = prepare({ agent: 'cursor', channel: 'inbox', question: '确认表格导出', replyTo: direct.id })
  assert.match(turn.context, /CSV/)
  const { id } = api('deskStart', turn)
  assert.equal(calls.length, 1)
  assert.equal(api('deskList').jobs.at(-1).state, 'queued')
  assert.throws(() => api('deskStart', turn), /已有待回复/)
  assert.equal(store.tool('codex', cwd, 'coagent_inbox').tasks, undefined)
  assert.equal(store.tool('cursor', outside, 'coagent_inbox').tasks, undefined)
  const { tasks } = store.tool('cursor', cwd, 'coagent_inbox')
  assert.equal(tasks[0].id, id)
  assert.equal(tasks[0].context, turn.context)
  assert.equal(api('deskList').jobs.at(-1).state, 'delivered')
  store.tool('cursor', cwd, 'coagent_reply', { id, text: '导出确认 abc012' })
  const answered = api('deskList').jobs.at(-1)
  assert.equal(answered.state, 'done')
  assert.equal(answered.shared, true)
  assert.equal(prepare({ agent: 'codex' }).context, '')
  assert.match(prepare({ agent: 'codex', memory: true }).context, /abc012/)
  assert.doesNotMatch(prepare({ agent: 'codex', cwd: outside, memory: true }).context, /abc012/)
  api('deskStart', prepare({ agent: 'codex', memory: true }))
  assert.equal(calls.length, 2)
  assert.equal(calls.at(-1).agent, 'codex')
  assert.match(calls.at(-1).prompt, /abc012/)
  calls.at(-1).resolve('检查通过')
  await tick()
  const waiting = api('deskStart', prepare({ agent: 'cursor', cwd: outside, channel: 'inbox' }))
  api('deskClear', { gid: group.id, project: answered.project })
  assert.deepEqual(
    api('deskList').jobs.map((j) => j.id),
    [waiting.id],
  )
  api('deskStop', waiting)
  assert.equal(store.tool('cursor', outside, 'coagent_inbox').tasks, undefined)
})
