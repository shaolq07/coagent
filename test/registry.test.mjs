import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { catalog } from '../backend/catalog.mjs'
import { Service } from '../backend/service.mjs'
import { directory } from '../backend/store.mjs'

function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'CoAgent 客户端 '))
  const data = join(home, 'Local data')
  const cwd = join(home, '测试项目 A')
  const outside = join(home, '测试项目 B')
  mkdirSync(join(cwd, '.git'), { recursive: true })
  mkdirSync(join(cwd, 'src'))
  mkdirSync(outside)
  const clients = []
  const app = new Service(data, home)
  t.after(async () => {
    await Promise.all(clients.map((client) => client.close()))
    if (!app.closed) app.close()
    assert.equal(dirname(resolve(home)), resolve(tmpdir()))
    rmSync(home, { recursive: true, force: true, maxRetries: 5 })
  })
  const api = (action, payload) => app.api(action, payload)
  const state = (id) => api('state').clients.find((c) => c.id === id)
  const config = (agent, workspace) => {
    const { text } = api('mcp', { agent, cwd: workspace })
    return JSON.parse(text.split('\n\n').at(-1))
  }

  // Use exactly the program and arguments a user would copy from the UI.
  async function connect(agent, launchDir, workspace) {
    const json = config(agent, workspace)
    const entry = json.mcpServers?.coagent ?? json.servers?.coagent ?? json
    const client = new Client({ name: 'coagent-registry-test', version: '1' })
    clients.push(client)
    await client.connect(
      new StdioClientTransport({
        command: entry.command,
        args: entry.args,
        cwd: launchDir,
        env: { HOME: home, USERPROFILE: home, COAGENT_HOME: home, COAGENT_DATA: data },
      }),
    )
    return async (name, args = {}) => {
      const result = await client.callTool({ name, arguments: args })
      if (result.isError) throw new Error(result.content[0].text)
      return result.structuredContent
    }
  }
  return { api, app, home, data, cwd, outside, state, config, connect }
}

test('the directory detects a local preset, lists every optional client and supports reversible registration', (t) => {
  const { api, home, data, config, cwd } = fixture(t)
  const defaults = ['codex', 'claude', 'antigravity', 'dsh']
  const initial = api('state').clients
  assert.deepEqual(
    initial.map((c) => c.id),
    defaults,
  )
  assert.ok(initial.every((c) => c.native && !c.removable))
  const list = () => api('catalog').items
  const native = ['cursor', 'opencode']
  const expected = [...native, ...catalog.map((c) => c.id)]
  assert.ok(catalog.length >= 10)
  assert.equal(new Set(expected).size, expected.length)
  const available = list()
  assert.deepEqual(available.map((c) => c.id).sort(), [...expected].sort())
  assert.equal(available.find((c) => c.id === 'qwen').detected, false)
  mkdirSync(join(home, '.qwen'))
  writeFileSync(join(home, '.qwen', 'settings.json'), '{}')
  const presets = list()
  assert.equal(presets.find((c) => c.id === 'qwen').detected, true)

  const before = readdirSync(home, { recursive: true }).sort()
  for (const preset of presets) {
    const { id, name, format } = preset
    assert.equal(preset.native, !['zed', 'goose', 'jetbrains'].includes(id))
    assert.equal(preset.history, native.includes(id))
    assert.equal(new URL(preset.url).protocol, 'https:')
    assert.deepEqual(api('addClient', { id }), { id, name })
    assert.throws(() => api('addClient', { id }))

    const json = config(id, cwd)
    const entry =
      id === 'opencode'
        ? json.mcp.coagent
        : format === 'command'
          ? json
          : json[format || 'mcpServers'].coagent
    const [program, ...args] = Array.isArray(entry.command) ? entry.command : [entry.command, ...entry.args]
    assert.equal(directory(program), directory(process.execPath))
    assert.deepEqual(args.slice(-5, -3), ['mcp', id])
    assert.deepEqual(args.slice(-3).map(directory), [data, home, cwd].map(directory))
  }
  assert.deepEqual(list(), [])
  const registered = api('state').clients
  for (const preset of presets) {
    const added = registered.find((c) => c.id === preset.id)
    assert.equal(added.native, preset.native)
    assert.equal(added.detected, preset.detected)
    assert.ok(added.removable && !added.installed && !added.contact)
  }
  for (const id of expected) {
    api('removeClient', { id })
    assert.throws(() => config(id))
  }
  assert.deepEqual(
    api('state').clients.map((c) => c.id),
    defaults,
  )
  assert.equal(list().length, expected.length)
  assert.deepEqual(readdirSync(home, { recursive: true }).sort(), before)
})

test('custom clients keep a server-issued ID across restarts and reject invalid names and reserved identities', (t) => {
  const { api, home, data, app, config } = fixture(t)
  const add = (p) => api('addClient', p)
  for (const name of ['  ', 'x'.repeat(41), 'a\nb', 'coDEX', ' Claude Code ', 'cUrSoR', 'GEMINI CLI'])
    assert.throws(() => add({ name }))
  for (const id of ['codex', 'local-unregistered', '__proto__', 'unknown'])
    assert.throws(() => add({ id, name: '自定义' }))
  assert.throws(() => api('removeClient', { id: 'codex' }))
  assert.throws(() => config('qwen'))
  const client = add({ name: '  自定义 Editor  ' })
  assert.match(client.id, /^local-[0-9a-f-]{36}$/)
  assert.equal(client.name, '自定义 Editor')
  assert.throws(() => add({ name: '自定义 EDITOR' }))
  assert.throws(() => add({ id: client.id, name: '另一个' }))
  const group = (members) => api('save', { name: 'invalid', members, scope: 'project' })
  assert.throws(() => group([client.id, 'unknown']))
  assert.throws(() => group([client.id, client.id]))
  assert.throws(() => group([client.id, 'qwen']))
  assert.deepEqual(api('state').groups, [])
  app.close()
  const reopened = new Service(data, home)
  try {
    assert.equal(reopened.api('state').clients.find((c) => c.id === client.id).name, client.name)
    reopened.api('removeClient', { id: client.id })
    assert.throws(() => reopened.api('mcp', { agent: client.id }))
    assert.notEqual(reopened.api('addClient', { name: client.name }).id, client.id)
  } finally {
    reopened.close()
  }
})

test('MCP configuration accepts an optional existing directory and rejects files or invalid paths', (t) => {
  const { api, config, cwd, home } = fixture(t)
  const { id } = api('addClient', { name: 'Workbench' })
  const dynamic = config(id).mcpServers.coagent
  assert.deepEqual(config(id, '').mcpServers.coagent, dynamic)
  const fixed = config(id, cwd).mcpServers.coagent
  assert.deepEqual(fixed.args, [...dynamic.args, directory(cwd)])
  assert.equal(directory(dynamic.args.at(-1)), directory(home))
  const file = join(cwd, 'notes.txt')
  writeFileSync(file, 'file')
  for (const path of [file, 'src', join(cwd, 'missing'), 'relative/path'])
    assert.throws(() => config(id, path))
})

test(
  'generated MCP subprocesses enforce group, project and identity, track contact and revoke live access',
  { timeout: 60000 },
  async (t) => {
    const { api, state, cwd, outside, connect } = fixture(t)
    const writer = api('addClient', { id: 'gemini' }).id
    const reader = api('addClient', { name: '我的助手' }).id
    const other = api('addClient', { id: 'copilot' }).id
    const peer = api('addClient', { id: 'qwen' }).id
    const { group } = api('save', { name: 'A', members: [writer, reader], scope: 'custom', roots: [cwd] })
    api('save', { name: 'B', members: [other, peer], scope: 'project' })
    assert.throws(() => api('save', { name: 'C', members: [writer, peer], scope: 'project' }))
    assert.throws(() => api('removeClient', { id: reader }))

    // Same client, different launch directories. A fixed workspace must take
    // precedence over the subprocess cwd. Without it the disallowed path fails.
    const [denied, write, read, separate] = await Promise.all([
      connect(writer, outside),
      connect(writer, outside, cwd),
      connect(reader, join(cwd, 'src')),
      connect(other, cwd),
    ])
    await assert.rejects(denied('coagent_peers'), /未获授权/)
    assert.ok(!state(writer).contact)
    assert.ok(!state(reader).contact)
    await assert.rejects(read('coagent_search', { cwd: outside }))
    await assert.rejects(read('coagent_remember', { text: 'blocked', sourceAgent: writer }))
    await assert.rejects(read('coagent_search', { gid: group.id }))
    assert.ok(!state(reader).contact)
    assert.deepEqual(await write('coagent_peers'), { group: 'A', peers: [reader] })
    assert.deepEqual(await separate('coagent_peers'), { group: 'B', peers: [peer] })
    assert.equal(state(writer).contact.evt, 'MCP')
    assert.ok(state(writer).contact.at > 0)
    const text = '演示版统一使用 CSV'
    assert.equal((await write('coagent_remember', { text })).saved, true)
    const result = await read('coagent_search', { query: 'CSV' })
    assert.equal(result.total, 1)
    assert.equal(result.items[0].agent, writer)
    assert.equal(result.items[0].body, text)
    assert.equal(result.items[0].project, directory(cwd))
    assert.equal(result.items[0].source, 'mcp')
    assert.equal(state(reader).contact.evt, 'MCP')
    assert.equal((await separate('coagent_search')).total, 0)
    await assert.rejects(separate('coagent_send', { to: reader, text: 'blocked' }))
    assert.equal((await write('coagent_send', { to: reader, text: '请核对' })).queued, true)
    const { messages } = await read('coagent_inbox')
    assert.deepEqual(
      messages.map((m) => [m.sender, m.body]),
      [[writer, '请核对']],
    )
    assert.equal(api('state').total, 1)

    api('pause', { id: group.id, paused: true })
    await assert.rejects(read('coagent_search'), /暂停/)
    await assert.rejects(write('coagent_remember', { text: 'blocked' }), /暂停/)
    assert.equal((await separate('coagent_peers')).group, 'B')
    api('pause', { id: group.id, paused: false })
    assert.equal((await read('coagent_search')).total, 1)
    api('remove', { id: group.id })
    assert.ok(!state(writer).contact)
    assert.equal(api('state').total, 0)
    api('removeClient', { id: reader })
    await assert.rejects(read('coagent_search'), /未获授权/)
    await assert.rejects(write('coagent_peers'), /未获授权/)
    assert.equal(state(reader), undefined)
  },
)
