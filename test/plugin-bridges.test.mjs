import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { bridges } from '../backend/plugin-bridges.mjs'

async function fixture(t, id) {
  const home = mkdtempSync(join(tmpdir(), 'CoAgent & 插件 '))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const helper = join(home, 'mock runner.mjs')
  const log = join(home, 'events.ndjson')
  writeFileSync(
    helper,
    String.raw`
    import { readFileSync, appendFileSync } from 'node:fs'
    const input = JSON.parse(readFileSync(0, 'utf8'))
    appendFileSync(process.argv[2], JSON.stringify(input) + '\n')
    if (input.event === 'prompt') process.stdout.write('项目交接\n第二行')
  `,
  )
  const argv = [process.execPath, helper, log]
  const [file] = bridges[id].files(home, argv, [])
  mkdirSync(dirname(file.path), { recursive: true })
  writeFileSync(file.path, file.edit(null, false))
  const { default: plugin } = await import(pathToFileURL(file.path).href)
  return {
    home,
    plugin,
    events() {
      return readFileSync(log, 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line))
    },
  }
}

for (const id of ['amp', 'cline']) {
  test(id + ' installs one removable, relocatable file and preserves unrelated content', () => {
    const b = bridges[id]
    const home = join(tmpdir(), 'fake home')
    const [file] = b.files(home, [process.execPath, 'source.mjs'], [])
    const base = id === 'amp' ? join(home, '.config', 'amp') : join(home, '.cline')
    assert.equal(file.path, join(base, 'plugins', 'coagent.js'))
    const source = file.edit(null, false)
    assert.equal(file.edit(source, false), source)
    assert.equal(file.edit(null, true), null)
    assert.equal(file.edit(source, true), null)
    const [moved] = b.files(home, [process.execPath, 'new path.mjs'], [])
    assert.equal(moved.edit(source, false), moved.edit(null, false))
    assert.equal(moved.edit(source, true), null)
    for (const existing of ['', 'export default {}', source + '// edited']) {
      assert.throws(() => file.edit(existing, false), /保留/)
      assert.throws(() => file.edit(existing, true), /保留/)
    }
    const e = { cwd: home, session: 'abc', event: 'reply', prompt: '问题', reply: '答案' }
    assert.deepEqual(b.decode(e), e)
    assert.equal(b.decode({ ...e, cwd: '.' }), undefined)
    assert.equal(b.decode({ ...e, session: '' }), undefined)
    assert.equal(b.decode({ ...e, event: 'tool' }), undefined)
    assert.equal(b.encode('context'), 'context')
    assert.equal(b.encode(''), undefined)
  })
}

const text = (value) => ({ type: 'text', text: value })
const thinking = { type: 'thinking', text: 'private' }

test('Missing CoAgent executable does not interrupt either agent', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'coagent-missing-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const load = async (id) => {
    const [file] = bridges[id].files(home, [join(home, 'missing.exe')], [])
    mkdirSync(dirname(file.path), { recursive: true })
    writeFileSync(file.path, file.edit(null, false))
    return (await import(pathToFileURL(file.path).href)).default
  }
  const amp = await load('amp')
  const handlers = {}
  amp({
    system: { workspaceRoot: pathToFileURL(home).href },
    helpers: { filePathFromURI: fileURLToPath },
    on: (name, handler) => {
      handlers[name] = handler
    },
  })
  assert.deepEqual(await handlers['agent.start']({ message: 'hello', thread: { id: 'T-1' } }), {})
  const cline = await load('cline')
  cline.setup({}, { cwd: home })
  const snapshot = { runId: 'r', conversationId: 'c', messages: [] }
  assert.equal(await cline.hooks.beforeRun({ snapshot }), undefined)
})

test('Amp injects a hidden message and records only the final visible response', async (t) => {
  const { home: cwd, plugin, events } = await fixture(t, 'amp')
  const handlers = {}
  plugin({
    system: { workspaceRoot: pathToFileURL(cwd).href },
    helpers: { filePathFromURI: fileURLToPath },
    on: (name, callback) => {
      handlers[name] = callback
    },
  })
  const turn = { message: '帮我整理项目', thread: { id: 'T-1' }, id: 3 }
  assert.deepEqual(await handlers['agent.start'](turn), {
    message: { content: '项目交接\n第二行', display: false },
  })
  assert.deepEqual(await handlers['agent.start']({ ...turn, changesWorkflow: 'ship' }), {})
  const messages = [
    { role: 'user', content: [text('hidden plugin instructions')] },
    { role: 'assistant', content: [text('intermediate'), { type: 'tool_use' }] },
    { role: 'assistant', stopReason: 'end_turn', content: [thinking, text('整理完成')] },
  ]
  await handlers['agent.end']({ ...turn, messages, status: 'cancelled' })
  await handlers['agent.end']({ ...turn, messages: messages.slice(0, 2), status: 'done' })
  await handlers['agent.end']({ ...turn, messages, status: 'done' })
  assert.deepEqual(events(), [
    { cwd, session: 'T-1', event: 'prompt', prompt: turn.message },
    { cwd, session: 'T-1', event: 'reply', reply: '整理完成' },
  ])
})

test('Cline uses session cwd, injects before input arrives, and excludes prior messages, hooks and reasoning', async (t) => {
  const { home: cwd, plugin, events } = await fixture(t, 'cline')
  plugin.setup({}, { cwd, session: { sessionId: 'main' } })
  const { beforeRun, afterRun } = plugin.hooks
  const old = { role: 'user', content: [text('old prompt')] }
  const snapshot = { runId: 'turn', conversationId: 'child', messages: [old] }
  assert.equal(await beforeRun({ snapshot: { ...snapshot, parentAgentId: 'parent' } }), undefined)
  assert.deepEqual(await beforeRun({ snapshot }), { appendContext: '项目交接\n第二行' })
  const messages = [
    old,
    { role: 'user', content: [text('总结进展')] },
    { role: 'user', metadata: { displayRole: 'system', userRunSpan: 0 }, content: [text('hidden')] },
    { role: 'tool', content: [text('tool result')] },
    { role: 'assistant', content: [{ type: 'reasoning', text: 'private' }, text('总结完成')] },
  ]
  await afterRun({ snapshot: { ...snapshot, messages }, result: { status: 'completed' } })
  await afterRun({ snapshot: { ...snapshot, messages }, result: { status: 'completed' } })
  assert.deepEqual(events(), [
    { cwd, session: 'main', event: 'prompt' },
    { cwd, session: 'main', event: 'reply', prompt: '总结进展', reply: '总结完成' },
  ])
})
