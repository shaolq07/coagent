import test from 'node:test'
import assert from 'node:assert/strict'
import { mention, matching } from '../ui/mentions.mjs'
const group = [
  { id: 'claude', name: 'Claude Code' },
  { id: 'codex', name: 'Codex' },
  { id: 'local-81', name: 'Orchid AI' },
]
test('project mentions match installed identities, aliases, mixed case and Chinese punctuation', () => {
  for (const text of ['@CC 总结', '@claude code: 总结', '@ClaudeCode，总结', '＠cc总结', '@Claude：总结']) {
    const r = mention(text, group)
    assert.equal(r.id, 'claude')
    assert.equal(r.body, '总结')
    assert.equal(r.complete, true)
  }
  assert.equal(mention('@Orchid AI 你好', group).id, 'local-81')
  assert.equal(mention('请 @codex 复核', group).body, '请 复核')
  assert.deepEqual(matching(group, 'cc'), [group[0]])
  assert.equal(mention('看下 test@example.net', group), null)
})
test('a mention never silently chooses an unrelated recipient', () => {
  assert.ok(mention('@CC @codex 复核', group).error)
  assert.equal(mention('@ccx hi', group).id, undefined)
  assert.equal(mention('@cc hi', group.slice(1)).id, undefined)
  assert.ok(mention('@cc hi', [...group, { name: 'cc', id: 'local-1' }]).error)
  assert.equal(mention('@', group).complete, false)
})
