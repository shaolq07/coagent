import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { parse as toml } from 'smol-toml'
import { parse as yaml } from 'yaml'
import { reviewCli } from '../backend/review-cli.mjs'
import { findCli, runCli, supportsDirectReply } from '../backend/runner.mjs'

function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'coagent 测试-'))
  const cwd = join(home, '项目')
  mkdirSync(cwd)
  t.after(() => rmSync(home, { recursive: true, force: true, maxRetries: 3 }))
  const env = { HOME: home, USERPROFILE: home, PATH: home, SystemRoot: process.env.SystemRoot }
  return { env, cwd, prompt: '请检查任务\n--yolo "引号" && 假命令 😁' }
}

const command = (source) => ({ command: process.execPath, args: ['-e', source, '--'] })
const win = process.platform === 'win32'
const read = (path) => readFileSync(path, 'utf8')
const json = (path) => JSON.parse(read(path))
const option = (args, flag) => {
  assert.ok(args.includes(flag), flag)
  return args[args.indexOf(flag) + 1]
}

test('resolves native clients and official Windows entry points, never wrappers or the Kiro IDE', (t) => {
  const { env } = fixture(t)
  function executable(file) {
    const path = join(env.HOME, file + (win ? '.exe' : ''))
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, '', { mode: 0o700 })
    return { command: path, args: [] }
  }
  executable('kiro')
  for (const [id, spec] of Object.entries(reviewCli)) {
    assert.equal(supportsDirectReply(id), true)
    for (const ext of ['.cmd', '.ps1']) writeFileSync(join(env.HOME, spec.bins[0] + ext), '')
    assert.equal(findCli(id, env), null, id)
    if (win && spec.modules) {
      const entry = join(env.HOME, spec.modules[0])
      mkdirSync(dirname(entry), { recursive: true })
      writeFileSync(entry, '')
      assert.deepEqual(findCli(id, env), { command: process.execPath, args: [entry] }, id)
    }
    const native = executable(join(spec.homeBin || '', spec.bins[0]))
    assert.deepEqual(findCli(id, env), native, id)
  }
  assert.equal(supportsDirectReply('constructor'), false)
})

test('launch profiles deny tools, MCP or implicit approvals without touching user settings', (t) => {
  const { env } = fixture(t)
  const launches = {}
  for (const [id, spec] of Object.entries(reviewCli)) {
    const launch = spec.workspace({ args: ['entry'] }, env)
    t.after(launch.cleanup)
    launches[id] = launch
    assert.equal(launch.error, undefined)
    assert.equal(launch.args[0], 'entry')
    assert.doesNotMatch(
      launch.args.join(' '),
      /--(?:yolo|trust|auto-approve|allow-all|dangerously|force|bypass)/,
    )
  }
  const { gemini, kimi, kiro, amp, codebuddy } = launches
  assert.equal(option(gemini.args, '--approval-mode'), 'plan')
  assert.equal(option(gemini.args, '--extensions'), 'none')
  assert.equal(reviewCli.gemini.env.NO_BROWSER, 'true')
  assert.equal(json(join(gemini.cwd, '.gemini/settings.json')).hooksConfig.enabled, false)
  const policy = toml(read(join(gemini.cwd, option(gemini.args, '--policy'))))
  assert.deepEqual(
    policy.rule.map((rule) => ({ ...rule })),
    [{ toolName: '*', decision: 'deny', priority: 999 }],
  )
  assert.doesNotMatch(reviewCli.gemini.encode('/command @file @D:/secrets'), /^\/|(?<!\\)@/)
  const profile = yaml(read(option(kimi.args, '--agent-file')).split('---')[1])
  assert.deepEqual(profile.tools, [])
  assert.deepEqual(profile.subagents, [])
  assert.ok(kimi.args.includes('--stdin'))
  assert.ok(kiro.args.includes('--no-interactive') && kiro.args.includes('--v3'))
  const agent = json(join(kiro.cwd, '.kiro/agents', option(kiro.args, '--agent') + '.json'))
  assert.deepEqual(agent.permissions.rules, [{ capability: 'all', effect: 'deny' }])
  assert.equal(agent.includeMcpJson, false)
  const settings = json(option(amp.args, '--settings-file'))
  assert.deepEqual(settings['amp.tools.disable'], ['*'])
  assert.equal(settings['amp.dangerouslyAllowAll'], false)
  assert.ok(codebuddy.args.includes('--strict-mcp-config'))
  assert.ok(codebuddy.args.includes('--no-session-persistence'))
  assert.equal(option(codebuddy.args, '--permission-mode'), 'dontAsk')
  assert.equal(option(codebuddy.args, '--tools'), '')
})

test('isolated turns receive input over stdin, report only the answer, and remove their profiles', async (t) => {
  const opts = fixture(t)
  for (const id of Object.keys(reviewCli)) {
    const source = `
      const input = require('node:fs').readFileSync(0, 'utf8')
      const result = JSON.stringify({input, args:process.argv.slice(1), cwd:process.cwd(), direct:process.env.COAGENT_DESK_DIRECT})
      const print = (data) => console.log(JSON.stringify(data))
      console.error('private stderr')
      switch(process.env.CLIENT) {
        case 'gemini': print({response:result,stats:{tools:{totalCalls:0}}}); break
        case 'kimi':
          print({role:'assistant',tool_calls:[{}],content:'private detail'})
          print({role:'assistant',content:result})
          print({type:'session.resume_hint',session_id:'secret'})
          break
        case 'amp':
        case 'codebuddy':
          print({type:'system',description:'private detail'})
          print({type:'result',subtype:'success',is_error:false,result})
          break
        default: console.log(result)
      }`
    const job = runCli({ ...opts, agent: id, command: command(source), env: { ...opts.env, CLIENT: id } })
    const response = JSON.parse(await job.done)
    assert.ok(response.input.endsWith(opts.prompt), id)
    assert.ok(!response.args.join(' ').includes('假命令'), id)
    assert.equal(response.direct, '1')
    assert.notEqual(response.cwd, opts.cwd)
    assert.equal(existsSync(response.cwd), false, id)
    assert.equal(existsSync(opts.cwd), true)
    assert.throws(() => reviewCli[id].parse('  \n'))
  }
})

test('unsupported modes fail closed and client diagnostics are not returned as replies', async (t) => {
  const opts = fixture(t)
  const mock = command(`
    require('node:fs').readFileSync(0)
    console.log('partial')
    console.error('unknown option: secret')
    process.exitCode = 1`)
  for (const agent of Object.keys(reviewCli))
    await assert.rejects(runCli({ ...opts, agent, command: mock }).done, /不支持所需的只读选项/)
  for (const agent of ['amp', 'codebuddy']) {
    assert.throws(() => reviewCli[agent].parse('{"type":"result","is_error":true,"result":"private"}'))
    assert.throws(() => reviewCli[agent].parse('{"type":"assistant","content":"partial"}'))
  }
  assert.throws(() => reviewCli.kimi.parse('{"type":"session.resume_hint","session_id":"private"}'))
  assert.throws(() => reviewCli.gemini.parse('{"error":{},"response":"private"}'))
  assert.throws(() => reviewCli.gemini.parse('{"response":"private","stats":{"tools":{"totalCalls":1}}}'))
})

test('a custom Amp endpoint aborts before the prompt reaches a replacement configuration', async (t) => {
  const opts = fixture(t)
  const file = join(opts.env.HOME, '.config/amp/settings.jsonc')
  mkdirSync(dirname(file), { recursive: true })
  const original = '{"amp.url":"https://internal.invalid",}'
  writeFileSync(file, original)
  await assert.rejects(
    runCli({ ...opts, agent: 'amp', command: command('console.log("unexpected")') }).done,
    /任务未发送/,
  )
  assert.equal(read(file), original)
})
