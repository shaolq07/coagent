import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { extraCli } from '../backend/extra-cli.mjs'

test('Qwen Code disables tools and hooks and requires a successful final result', () => {
  const { args, env, parse } = extraCli.qwen
  assert.ok(args.includes('--safe-mode'))
  assert.equal(args[args.indexOf('--approval-mode') + 1], 'plan')
  assert.equal(args[args.indexOf('--max-tool-calls') + 1], '0')
  assert.equal(env.QWEN_CODE_RELAUNCH_ARGS, '')
  const result = { type: 'result', subtype: 'success', is_error: false, result: '完成\n第二行' }
  assert.equal(parse(JSON.stringify([{ type: 'assistant', text: 'skip' }, result])), result.result)
  for (const value of [
    'not json',
    '[]',
    JSON.stringify([{ type: 'assistant', text: 'skip' }]),
    JSON.stringify({ ...result, is_error: true }),
    JSON.stringify({ ...result, subtype: 'error' }),
  ])
    assert.throws(() => parse(value))
})

test('OpenCode V1 uses a private session and a deny-by-default read-only agent', () => {
  const { args, env } = extraCli.opencode
  assert.ok(args.includes('--pure'))
  assert.equal(env.OPENCODE_DB, ':memory:')
  assert.equal(env.OPENCODE_DISABLE_PROJECT_CONFIG, 'true')
  const profile = JSON.parse(env.OPENCODE_CONFIG_CONTENT)
  assert.equal(profile.permission, 'deny')
  assert.equal(profile.share, 'disabled')
  const name = args[args.indexOf('--agent') + 1]
  assert.equal(profile.agent[name].mode, 'primary')
  assert.deepEqual(profile.agent[name].permission, {
    '*': 'deny',
    read: 'allow',
    glob: 'allow',
    grep: 'allow',
  })
})

test('OpenCode V1 does not dispatch to unverified binaries, V2, custom profiles or MCP startup', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'coagent-extra-'))
  t.after(() => rmSync(home, { force: true, recursive: true, maxRetries: 3 }))
  const env = { USERPROFILE: home, HOME: home }
  const pkg = join(home, 'node_modules/opencode-ai')
  const exe = join(pkg, 'bin', process.platform === 'win32' ? 'opencode.exe' : 'opencode')
  mkdirSync(join(pkg, 'bin'), { recursive: true })
  writeFileSync(exe, 'MZfixture', { mode: 0o755 })
  const identify = (version) =>
    writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: 'opencode-ai', version }))
  const { resolve } = extraCli.opencode
  assert.equal(resolve(home, env), null)
  identify('2.0.0')
  assert.equal(resolve(home, env), null)
  identify('1.19.6')
  assert.ok(resolve(home, env)?.command.endsWith(process.platform === 'win32' ? 'opencode.exe' : 'opencode'))
  assert.equal(resolve(home, { ...env, OPENCODE_CONFIG: 'custom' }), null)
  const config = join(home, '.config/opencode')
  mkdirSync(config, { recursive: true })
  writeFileSync(join(config, 'opencode.jsonc'), '{"mcp":{"test":{"enabled":true}}}')
  assert.equal(resolve(home, env), null)
})

test('OpenCode JSON events only return the final completed answer and fail closed on truncated or mixed results', () => {
  const { parse } = extraCli.opencode
  const row = (type, props = {}, id = '1', sessionID = 's') =>
    JSON.stringify({ type, sessionID, part: { messageID: id, ...props } })
  const start = row('step_start')
  const end = row('step_finish', { reason: 'stop' })
  const other = row('step_finish', { reason: 'tool-calls' })
  const text = row('text', { text: '用于验收' })
  const transcript = [
    start,
    row('text', { text: 'checking' }),
    other,
    start,
    row('reasoning', { text: 'ignore' }),
    text,
    end,
  ].join('\r\n')
  assert.equal(parse(transcript), '用于验收')
  for (const rows of [
    [start, text],
    [start, text, other],
    [start, text, row('error'), end],
    [start, text, row('step_finish', { reason: 'stop' }, '2')],
    [start, text, row('step_finish', { reason: 'stop' }, '1', 'other')],
  ])
    assert.throws(() => parse(rows.join('\n')))
})
