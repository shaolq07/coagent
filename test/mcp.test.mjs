import assert from 'node:assert/strict'
import { PassThrough } from 'node:stream'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { runMcp } from '../backend/mcp.mjs'
import { mcpConfig } from '../backend/mcp-config.mjs'

// Exercise the real child process and SDK framing without opening any user data.
const entry = new URL('../backend/mcp.mjs', import.meta.url).href
const script = `
  import { runMcp } from ${JSON.stringify(entry)};
  let count = 0;
  await runMcp({ async call(name, args) {
    count++;
    if (args.to === 'outside') throw new Error('无权发送');
    return { name, args, count };
  }});
  process.stderr.write('closed');
`

test(
  'MCP stdio negotiates tools, validates identity boundaries and exits on EOF',
  { timeout: 15000 },
  async () => {
    const client = new Client({ name: 'coagent-test', version: '1' })
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: ['--input-type=module', '--eval', script],
      stderr: 'pipe',
    })
    let stderr = ''
    transport.stderr.on('data', (chunk) => {
      stderr += chunk
    })
    try {
      await client.connect(transport)
      assert.equal(client.getServerVersion().name, 'coagent')
      const { tools } = await client.listTools()
      const calls = {
        coagent_search: { query: '项目进度', limit: 2 },
        coagent_remember: { text: '决定\n分两期上线' },
        coagent_peers: {},
        coagent_send: { to: 'peer-id', text: '请复核设计。' },
        coagent_inbox: {},
        coagent_reply: { id: '4de17196-92bb-469f-bf9e-abeee003c55a', text: '检查完成' },
      }
      assert.deepEqual(tools.map((tool) => tool.name).sort(), Object.keys(calls).sort())
      let count = 0
      for (const { name, inputSchema, annotations } of tools) {
        assert.equal(inputSchema.additionalProperties, false)
        assert.equal(annotations.readOnlyHint, ['coagent_search', 'coagent_peers'].includes(name))
        const args = calls[name]
        const result = await client.callTool({ name, arguments: args, _meta: { cwd: 'ignored' } })
        assert.deepEqual(result.structuredContent, { name, args, count: ++count })
        assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent)
      }
      for (const [name, args] of [
        ['coagent_search', { cwd: 'different-project' }],
        ['coagent_peers', { groupId: 'another-group' }],
        ['coagent_send', { to: 'peer', text: 'hi', sourceAgent: 'codex' }],
        ['coagent_remember', { text: 'hi', from: 'other' }],
        ['coagent_inbox', { agent: 'other' }],
        ['coagent_reply', { id: 'wrong', text: 'invalid id' }],
        ['coagent_reply', { id: '4de17196-92bb-469f-bf9e-abeee003c55a', text: 'hi', agent: 'spoof' }],
        ['coagent_reply', { id: '4de17196-92bb-469f-bf9e-abeee003c55a', text: ' ' }],
        ['coagent_search', { limit: -1 }],
        ['coagent_search', { limit: 1.5 }],
        ['coagent_search', { limit: '1' }],
        ['coagent_search', { limit: 10000 }],
        ['coagent_remember', { text: '   ' }],
        ['coagent_remember', { text: 'a'.repeat(100000) }],
        ['coagent_send', { text: 'hi' }],
        ['coagent_send', { to: '   ', text: 'hi' }],
        ['coagent_unknown', {}],
      ]) {
        const failure = await client.callTool({ name, arguments: args })
        assert.equal(failure.isError, true, name)
      }
      // No invalid calls reached the application. Missing optional input is valid.
      const recent = await client.callTool({ name: 'coagent_search' })
      assert.deepEqual(recent.structuredContent, { name: 'coagent_search', args: {}, count: count + 1 })
      const denied = await client.callTool({ name: 'coagent_send', arguments: { to: 'outside', text: 'hi' } })
      assert.equal(denied.isError, true)
      assert.equal(denied.content[0].text, '无权发送')
    } finally {
      await client.close()
    }
    assert.match(stderr, /closed$/)
  },
)

test('MCP closes cleanly on an empty probe and releases stream listeners', async () => {
  const input = new PassThrough()
  const output = new PassThrough()
  const done = runMcp({ input, output, call: assert.fail })
  input.end()
  await done
  assert.equal(input.listenerCount('data'), 0)
  assert.equal(input.listenerCount('error'), 0)
  assert.equal(output.listenerCount('error'), 0)
  assert.equal(output.readableLength, 0)
})

test('MCP guides preserve Windows paths, spaces and argument boundaries', () => {
  const exe = String.raw`C:\Program Files\项目\node.exe`
  const args = [String.raw`D:\我的文档\工具\start.mjs`, 'mcp', 'name "test"']
  for (const agent of ['antigravity', 'claude']) {
    const [guide, config] = mcpConfig(agent, exe, args).split('\n\n')
    assert.ok(guide.includes(agent === 'claude' ? '.mcp.json' : '.agents/mcp_config.json'))
    assert.deepEqual(JSON.parse(config).mcpServers.coagent, { command: exe, args })
  }
  const toml = mcpConfig('codex', exe, args)
  assert.ok(toml.includes('[mcp_servers.coagent]'))
  assert.ok(toml.includes('command = ' + JSON.stringify(exe)))
  assert.ok(toml.includes('args = ' + JSON.stringify(args)))
  const yaml = mcpConfig('dsh', exe, args)
  assert.ok(yaml.includes('@deepseek-ai/dsh-mcp-client'))
  assert.ok(yaml.includes('command: ' + JSON.stringify(exe)))
  assert.ok(yaml.includes('args: ' + JSON.stringify(args)))
  assert.throws(() => mcpConfig('other', exe, args), RangeError)
})
