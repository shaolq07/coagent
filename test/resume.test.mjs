import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Service } from '../backend/service.mjs'
import { groupConfig } from '../backend/store.mjs'
import { handleHook } from '../backend/hook.mjs'

function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'coagent-resume-'))
  const cwd = join(home, '中文项目'),
    other = join(home, 'other')
  mkdirSync(cwd)
  mkdirSync(other)
  const service = new Service(join(home, 'data'), home)
  const s = service.store
  t.after(() => {
    service.close()
    rmSync(home, { recursive: true, force: true, maxRetries: 3 })
  })
  const g = groupConfig(
    {
      name: '互联',
      members: ['codex', 'claude'],
      roots: [cwd, other],
      scope: 'custom',
      live: true,
      inject: true,
    },
    [],
  )
  s.save(g)
  const base = { agent: 'claude', cwd }
  const api = (action, opts = {}) => service.api(action, { ...base, ...opts })
  const hook = (session, opts = {}) =>
    handleHook(s, 'claude', { hook_event_name: 'SessionStart', session_id: session, cwd, ...opts })
      ?.hookSpecificOutput?.additionalContext || ''
  let n = 0
  const add = (session, text, opts = {}) => {
    assert.ok(
      s.record(g, {
        agent: 'codex',
        cwd,
        session,
        text,
        role: 'user',
        at: Date.now() - 10000 + ++n,
        ...opts,
      }),
    )
    return s.one('SELECT last_insert_rowid() AS id').id
  }
  const first = add('A', '历史话题')
  const anchor = add('A', '约定明天去杭州', { role: 'assistant' })
  const latest = add('B', '更近的话题')
  const foreign = add('A', '其他项目的秘密', { cwd: other })
  return { api, hook, s, g, add, first, anchor, latest, foreign, other }
}
test('desk offers project-scoped conversations and previews only the selected exchange', (t) => {
  const { api, anchor, foreign, s } = fixture(t)
  const { items } = api('deskSessions')
  assert.deepEqual(api('deskSessions', { includeItems: false }).items, [])
  assert.equal(items.length, 2)
  assert.deepEqual(
    items.map((x) => [x.title, x.count]),
    [
      ['更近的话题', 1],
      ['历史话题', 2],
    ],
  )
  assert.ok(!JSON.stringify(items).includes('约定明天去杭州'))
  const input = { memory: true, resume: anchor, question: '继续' }
  const preview = api('deskPreview', input)
  assert.match(preview.context, /历史话题/)
  assert.match(preview.context, /杭州/)
  assert.doesNotMatch(preview.context, /更近|秘密/)
  assert.equal(preview.sources[0].agent, 'codex')
  assert.equal(preview.sources[0].count, 2)
  assert.equal(s.one('SELECT count(*) n FROM recall').n, 0)
  assert.throws(() => api('deskPreview', { ...input, memory: false }))
  assert.throws(() => api('deskPreview', { ...input, resume: foreign }))
})
test('original client selection survives previews, old sessions and other projects; consumed only once', (t) => {
  const { api, hook, s, other, anchor, foreign } = fixture(t)
  hook('already-open')
  assert.throws(() => api('resumeNext', { resume: foreign }))
  assert.throws(() => api('resumeNext', { agent: 'codex', resume: anchor }))
  assert.equal(api('resumeNext', { resume: anchor }).pending.id, anchor)
  api('preview')
  api('deskPreview', { memory: true })
  hook('already-open', { hook_event_name: 'UserPromptSubmit', prompt: '继续' })
  hook('other-client', { cwd: other })
  assert.equal(api('deskSessions').pending.id, anchor)
  const result = hook('new-client')
  assert.match(result, /杭州/)
  assert.doesNotMatch(result, /更近|秘密/)
  assert.equal(api('deskSessions').pending, null)
  const state = api('state').clients.find((c) => c.id === 'claude')
  assert.equal(state.recall.sources[0].count, 2)
  assert.equal(state.delivered, state.recall.at)
  assert.ok(!JSON.stringify(s.all('SELECT * FROM recall')).includes('杭州'))
  assert.equal(hook('new-client', { hook_event_name: 'UserPromptSubmit', prompt: '继续' }), '')
  assert.match(hook('another-client'), /更近/)
})
test('cancel, timeout, forget and changing group consent invalidate next-session choices', (t) => {
  const { api, s, g, latest, anchor, hook } = fixture(t)
  api('resumeNext', { resume: anchor })
  assert.equal(api('resumeNext', { resume: null }).pending, null)
  api('resumeNext', { resume: anchor })
  s.run('UPDATE resume_next SET at=0')
  assert.equal(api('deskSessions').pending, null)
  api('resumeNext', { resume: anchor })
  api('forget', { id: anchor })
  assert.equal(api('deskSessions').pending, null)
  assert.throws(() => api('resumeNext', { resume: anchor }))
  api('resumeNext', { resume: latest })
  s.save({ ...g, inject: false })
  assert.equal(api('deskSessions').pending, null)
  assert.throws(() => api('resumeNext', { resume: latest }))
  assert.equal(hook('disabled'), '')
})
test('a long answer retains the ending with sensitive fields filtered before shortening', (t) => {
  const { api, add } = fixture(t)
  const id = add('long', '开头' + 'x'.repeat(12500) + '\ntoken=private-example-123\n下一步验证蓝色陶罐', {
    role: 'assistant',
  })
  const preview = api('deskPreview', { memory: true, resume: id })
  assert.match(preview.context, /下一步验证蓝色陶罐/)
  assert.doesNotMatch(preview.context, /private-example/)
})
