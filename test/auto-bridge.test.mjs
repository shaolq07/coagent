import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, existsSync, writeFileSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { parse } from 'yaml'
import { Service, cli } from '../backend/service.mjs'
import { handleBridge } from '../backend/bridges.mjs'
import { directory } from '../backend/store.mjs'

const automatic = [
  'gemini',
  'qwen',
  'qoder',
  'kimi',
  'vibe',
  'copilot',
  'trae',
  'codebuddy',
  'kiro',
  'devin',
  'openhands',
  'amp',
  'cline',
]
function fixture(t, ids) {
  const home = mkdtempSync(join(tmpdir(), 'coagent-auto-'))
  const project = join(home, '工作区 A'),
    other = join(home, 'other'),
    data = join(home, 'db')
  for (const p of [project, other]) mkdirSync(p)
  const service = new Service(data, home)
  t.after(() => {
    service.close()
    if (dirname(home) === resolve(tmpdir())) rmSync(home, { recursive: true, force: true, maxRetries: 4 })
  })
  const api = (action, p) => service.api(action, p)
  ids.forEach((id) => api('addClient', { id }))
  const input = {
    name: 'Local links',
    members: ['claude', ...ids],
    scope: 'custom',
    roots: [project],
    inject: true,
    live: true,
    history: false,
  }
  return { service, api, home, data, project, other, input }
}
function sample(id, cwd, session = 's1') {
  if (id === 'copilot') return [{ cwd, sessionId: session, source: 'startup' }, 'sessionStart']
  if (id === 'openhands') return [{ working_dir: cwd, event_type: 'SessionStart', session_id: session }]
  if (id === 'amp' || id === 'cline') return [{ cwd, session, event: 'prompt' }]
  return [{ cwd, session_id: session, hook_event_name: id === 'vibe' ? 'session_start' : 'SessionStart' }]
}
test('all 13 launch routes deliver an in-scope peer note, respect revocation and can be reinstalled', (t) => {
  const { api, service, project, other, input } = fixture(t, automatic)
  const plan = api('plan', input)
  assert.equal(plan.paths.length, 14)
  assert.ok(plan.paths.every((p) => !existsSync(p)))
  const { group } = api('save', input)
  const installed = () =>
    api('state')
      .clients.filter((c) => automatic.includes(c.id) && c.installed)
      .map((c) => c.id)
  assert.deepEqual(installed(), automatic)
  assert.deepEqual(api('save', group).warnings, [])
  api('note', { agent: 'claude', cwd: project, text: 'orchid-1874' })
  const call = (id, dir) => {
    const [input, extra] = sample(id, dir)
    return handleBridge(service.store, id, input, extra, {})
  }
  for (const id of automatic) {
    assert.equal(call(id, other), undefined, id + ' wrong workspace')
    assert.match(JSON.stringify(call(id, project)) || '', /orchid-1874/, id + ' first contact')
  }
  assert.equal(api('state').clients.filter((c) => c.delivered).length, 13)
  api('pause', { id: group.id, paused: true })
  for (const id of automatic) assert.equal(call(id, project), undefined)
  const result = api('remove', { id: group.id })
  assert.deepEqual(result.warnings, [])
  assert.equal(installed().length, 0)
  assert.equal(api('state').clients.filter((c) => c.delivered).length, 0)
  for (const id of automatic) assert.equal(call(id, project), undefined)
  api('save', input)
  assert.deepEqual(installed(), automatic)
})

test('directory binding switches on save, not preview, and blocked installs keep unrelated settings intact', (t) => {
  const { api, project, other, input, home } = fixture(t, ['kiro', 'openhands', 'qwen'])
  const kiro = (root) => join(directory(root), '.kiro/hooks/coagent.json')
  const q = join(home, '.qwen/settings.json')
  mkdirSync(dirname(q))
  writeFileSync(q, '{"hooks":false}')
  assert.throws(() => api('save', input), /Qwen/)
  assert.equal(existsSync(kiro(project)), false)
  assert.equal(readFileSync(q, 'utf8'), '{"hooks":false}')
  writeFileSync(q, '{// private preference\n"theme":"my own"}')
  assert.throws(() => api('save', { ...input, scope: 'project' }), /指定目录/)
  const { group } = api('save', input)
  assert.ok(existsSync(kiro(project)))
  const changed = { ...group, roots: [other] }
  const preview = api('plan', changed)
  assert.ok(preview.detach.includes(kiro(project)))
  assert.equal(existsSync(kiro(other)), false)
  api('save', changed)
  assert.ok(existsSync(kiro(other)))
  assert.equal(existsSync(kiro(project)), false)
  api('remove', changed)
  assert.ok(readFileSync(q, 'utf8').includes('private preference'))
})

test('Zed and goose register local MCP once, JetBrains gets a project rule, never write conversation text', (t) => {
  const { api, input, home, project } = fixture(t, ['zed', 'goose', 'jetbrains'])
  const { paths } = api('plan', input)
  const yaml = paths.find((p) => p.endsWith('.yaml'))
  const json = paths.find((p) => p.endsWith('settings.json') && p.toLowerCase().includes('zed'))
  const guide = paths.find((p) => p.endsWith('AGENTS.md'))
  for (const p of [yaml, json, guide]) mkdirSync(dirname(p), { recursive: true })
  writeFileSync(yaml, '# preserve me\nextensions:\n  dev:\n    type: builtin\n    enabled: true\n')
  writeFileSync(json, '{"context_servers":{"existing":{"command":"local"}}}')
  writeFileSync(guide, 'My own instructions.')
  const { group } = api('save', input)
  api('note', { agent: 'claude', cwd: project, text: 'Never put this in my repo 7822' })
  api('save', group)
  const read = (p) => readFileSync(p, 'utf8')
  const z = JSON.parse(read(json)),
    g = parse(read(yaml))
  assert.equal(z.context_servers.coagent.args[3], 'zed')
  assert.equal(g.extensions.coagent.args[3], 'goose')
  assert.equal(g.extensions.coagent.args[2], 'mcp')
  assert.equal(g.extensions.coagent.args.at(-1), '--coagent-guided')
  assert.equal(read(guide).match(/coagent_search/g).length, 1)
  assert.ok(paths.every((p) => !read(p).includes('7822')))
  assert.ok(
    api('state')
      .clients.filter((c) => input.members.includes(c.id))
      .every((c) => c.installed),
  )
  assert.deepEqual(api('remove', group).warnings, [])
  assert.deepEqual(JSON.parse(read(json)), { context_servers: { existing: { command: 'local' } } })
  assert.deepEqual(parse(read(yaml)), { extensions: { dev: { type: 'builtin', enabled: true } } })
  assert.ok(read(yaml).includes('preserve me'))
  assert.equal(read(guide), 'My own instructions.')
  assert.equal(existsSync(join(project, '.aiassistant/rules/coagent.md')), false)
})

test('a failed legacy installation rolls back new adapters and refuses linked project settings', (t) => {
  const { api, input, home, project, other } = fixture(t, ['qwen', 'amp', 'openhands'])
  const q = join(home, '.qwen/settings.json')
  mkdirSync(dirname(q))
  writeFileSync(q, '{"theme":"violet"}')
  mkdirSync(join(home, '.claude'))
  writeFileSync(join(home, '.claude/settings.json'), 'invalid')
  assert.throws(() => api('save', input))
  assert.equal(readFileSync(q, 'utf8'), '{"theme":"violet"}')
  assert.equal(api('state').groups.length, 0)
  const link = join(project, '.openhands')
  if (!existsSync(link)) symlinkSync(other, link, process.platform === 'win32' ? 'junction' : 'dir')
  else {
    const dir = join(other, '.openhands')
    symlinkSync(join(home, '.qwen'), dir, process.platform === 'win32' ? 'junction' : 'dir')
  }
  assert.throws(() => api('plan', { ...input, roots: [project, other] }), /链接/)
})
test('the real CLI entrypoint returns native JSON or raw text and does not rely on the management window', (t) => {
  const { api, home, data, input, project } = fixture(t, ['qwen', 'copilot', 'amp'])
  api('save', input)
  api('note', { agent: 'claude', cwd: project, text: 'DEMO-4526' })
  for (const id of ['qwen', 'copilot', 'amp']) {
    const [payload, extra] = sample(id, project)
    const [exe, ...args] = cli(data, home, id, 'hook')
    const response = spawnSync(exe, extra ? [...args, extra] : args, {
      input: JSON.stringify(payload),
      encoding: 'utf8',
      windowsHide: true,
      timeout: 25000,
    })
    assert.equal(response.status, 0, response.stderr)
    const out = id === 'amp' ? response.stdout : JSON.parse(response.stdout)
    assert.match(
      id === 'amp'
        ? out
        : id === 'copilot'
          ? out.additionalContext
          : out.hookSpecificOutput.additionalContext,
      /DEMO-4526/,
    )
  }
})
