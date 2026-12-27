import test from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdirSync,
  mkdtempSync,
  writeFileSync,
  rmSync,
  existsSync,
  readFileSync,
  realpathSync,
  symlinkSync,
} from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as wait } from 'node:timers/promises'
import { cliDirectories, findCli, runCli } from '../backend/runner.mjs'

const win = process.platform === 'win32'

function fixture(t, agent = 'codex') {
  const home = mkdtempSync(join(tmpdir(), 'coagent 问答-'))
  const cwd = join(home, 'project')
  mkdirSync(cwd)
  const app = join(cwd, 'mock.mjs')
  const env = {
    HOME: home,
    USERPROFILE: home,
    CODEX_HOME: join(home, 'user'),
    SystemRoot: process.env.SystemRoot,
  }
  const prompt = '测试 👓 一行\n--help $" & whoami | `echo command` $(test)'
  const command = { command: process.execPath, args: [app] }
  t.after(() => rmSync(home, { force: true, recursive: true, maxRetries: 5 }))
  const params = { cwd, env, prompt, command, agent }
  function run(source, overrides) {
    writeFileSync(app, source)
    return runCli({ ...params, ...overrides })
  }
  return { cwd, env, prompt, run, params }
}

const readInput = String.raw`
  import { writeFileSync } from 'node:fs'
  const chunks=[]
  for await(const chunk of process.stdin)chunks.push(chunk)
  writeFileSync('input.json',JSON.stringify({args:process.argv.slice(2),prompt:Buffer.concat(chunks).toString()}))
`
const argsFor = ({ cwd, prompt }) => {
  const input = JSON.parse(readFileSync(join(cwd, 'input.json'), 'utf8'))
  assert.equal(input.prompt, prompt)
  assert.ok(!input.args.some((arg) => arg.includes('whoami')))
  return input.args
}

test('CLI resolution only uses supported tools and never launches .cmd or .ps1 wrappers', (t) => {
  const { cwd } = fixture(t)
  const env = { PATH: cwd }
  for (const suffix of ['.cmd', '.ps1']) writeFileSync(join(cwd, 'codex' + suffix), 'not executable')
  assert.equal(findCli('codex', env), null)
  assert.equal(findCli('../codex', env), null)
  assert.equal(findCli('constructor', env), null)
  if (win) {
    const js = join(cwd, 'node_modules/@openai/codex/bin/codex.js')
    mkdirSync(dirname(js), { recursive: true })
    writeFileSync(js, '')
    assert.deepEqual(findCli('codex', env), { command: process.execPath, args: [js] })
  }
  const native = join(cwd, win ? 'codex.exe' : 'codex')
  writeFileSync(native, '', { mode: 0o755 })
  assert.deepEqual(findCli('codex', env), { command: native, args: [] })
})

test('PATH lookup trims quoted paths and skips relative and network entries', (t) => {
  const { cwd } = fixture(t)
  const path = join(cwd, win ? 'codex.exe' : 'codex')
  writeFileSync(path, '', { mode: 0o755 })
  const env = { Path: '  "' + cwd + '"  ' }
  assert.deepEqual(findCli('codex', env), { command: path, args: [] })
  for (const PATH of ['', '.', 'bin', '//unavailable/share', '\\\\unavailable\\share']) {
    assert.deepEqual(cliDirectories('codex', { PATH }), [])
  }
})

test('Windows namesake desktop apps on PATH do not take precedence over a CLI', { skip: !win }, (t) => {
  const { env } = fixture(t)
  const root = join(env.USERPROFILE, 'AppData/Local/Programs')
  for (const [agent, install] of [
    ['codex', 'OpenAI/Codex'],
    ['claude', 'Claude'],
  ]) {
    const desktop = join(root, install)
    mkdirSync(desktop, { recursive: true })
    writeFileSync(join(desktop, agent + '.exe'), '')
    const profile = { ...env, PATH: desktop }
    assert.equal(findCli(agent, profile), null)
    const cli = agent === 'codex' ? join(desktop, 'bin') : join(env.USERPROFILE, '.local/bin')
    mkdirSync(cli, { recursive: true })
    const command = join(cli, agent + '.exe')
    writeFileSync(command, '')
    assert.deepEqual(findCli(agent, profile), { command, args: [] })
  }
})

test(
  'Windows runs only the approved npm entry with the supplied profile and no PATH',
  { skip: !win },
  async (t) => {
    const { env, cwd, prompt } = fixture(t)
    const npm = join(env.USERPROFILE, 'AppData/Roaming/npm')
    const path = join(npm, 'node_modules/@anthropic-ai/claude-code/cli.js')
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(join(npm, 'claude.cmd'), 'exit 1')
    writeFileSync(join(npm, 'claude.ps1'), 'exit 1')
    assert.equal(findCli('claude', env), null)
    writeFileSync(
      path,
      String.raw`
    process.stdin.setEncoding('utf8')
    let message = ''
    process.stdin.on('data', chunk => message += chunk)
    process.stdin.on('end', () => console.log(JSON.stringify({
      type: 'result', subtype: 'success', result: message
    })))
  `,
    )
    assert.deepEqual(findCli('claude', env), { command: process.execPath, args: [path] })
    assert.equal(await runCli({ agent: 'claude', env, cwd, prompt }).done, prompt)
  },
)

test('Codex receives stdin, not arguments, and returns only the final message of a complete read-only turn', async (t) => {
  const f = fixture(t)
  const progress = []
  const { done, stop } = f.run(
    readInput +
      String.raw`
    console.log('untrusted log')
    console.log('{"type":"turn.started"}')
    console.log('{"type":"item.started","item":{"type":"command_execution","command":"secret"}}')
    console.log('{"type":"item.completed","item":{"type":"agent_message","text":"partial"}}')
    const bytes=Buffer.from('{"type":"item.completed","item":{"type":"agent_message","text":"中文💻"}}\r\n')
    const end=bytes.indexOf('💻')+2
    process.stdout.write(bytes.subarray(0,end))
    await new Promise(r=>setTimeout(r,20))
    process.stdout.write(bytes.subarray(end))
    process.stdout.write('{"type":"turn.completed"}')
  `,
    { onProgress: (s) => progress.push(s) },
  )
  assert.equal(await done, '中文💻')
  stop()
  assert.ok(progress.includes('正在查阅项目'))
  assert.ok(!progress.join('').includes('secret'))
  const args = argsFor(f)
  for (const flag of ['--ephemeral', '--json', '--ignore-user-config', '--ignore-rules', 'hooks', 'plugins'])
    assert.ok(args.includes(flag))
  assert.equal(args[args.indexOf('--sandbox') + 1], 'read-only')
  assert.equal(args.at(-1), '-')
})

test('Claude only exposes read tools, excludes project settings, MCP and user hooks, and returns the result', async (t) => {
  const f = fixture(t, 'claude')
  const { done } = f.run(
    readInput +
      String.raw`
    console.log('{"type":"system","subtype":"init"}')
    console.log('{"type":"assistant","message":{"content":"internal"}}')
    console.log('{"type":"result","subtype":"success","result":"final","is_error":false}')
  `,
  )
  assert.equal(await done, 'final')
  const args = argsFor(f)
  for (const flag of ['-p', '--strict-mcp-config', '--no-session-persistence', '--disable-slash-commands'])
    assert.ok(args.includes(flag))
  assert.equal(args[args.indexOf('--permission-mode') + 1], 'dontAsk')
  assert.equal(args[args.indexOf('--tools') + 1], 'Read,Glob,Grep')
  assert.equal(args[args.indexOf('--setting-sources') + 1], 'user')
  assert.deepEqual(JSON.parse(args[args.indexOf('--settings') + 1]), { disableAllHooks: true })
})

test(
  'Windows checks the project and aliased profile without reading configurations above it',
  { skip: !win },
  async (t) => {
    const f = fixture(t)
    const parent = f.env.HOME
    const profile = join(parent, 'profile')
    const alias = join(parent, 'alias')
    const workspace = join(profile, 'workspace')
    mkdirSync(workspace, { recursive: true })
    symlinkSync(profile, alias, 'junction')
    const env = { ...f.env, USERPROFILE: alias, CODEX_HOME: join(alias, '.codex') }
    const options = { cwd: realpathSync.native(workspace), env }
    const config = (where) => {
      mkdirSync(join(where, '.codex'))
      writeFileSync(join(where, '.codex/config.toml'), 'model_provider="custom"')
    }
    config(parent)
    const mock =
      readInput +
      `
    console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'ok'}}))
    console.log(JSON.stringify({type:'turn.completed'}))`
    assert.equal(await f.run(mock, options).done, 'ok')
    config(profile)
    await assert.rejects(f.run(mock, options).done, /自定义服务/)
    writeFileSync(join(profile, '.codex/config.toml'), 'model_provider="openai"')
    config(workspace)
    await assert.rejects(f.run(mock, options).done, /自定义服务/)
  },
)

test('custom provider, unparseable config or unsupported CLI is blocked before any send', async (t) => {
  const f = fixture(t)
  mkdirSync(f.env.CODEX_HOME)
  mkdirSync(join(f.cwd, '.codex'))
  const config = join(f.env.CODEX_HOME, 'config.toml')
  writeFileSync(config, 'model_provider="sensitive-provider"')
  await assert.rejects(f.run(readInput).done, /自定义服务/)
  writeFileSync(config, 'model_provider="openai"')
  writeFileSync(join(f.cwd, '.codex/config.toml'), 'openai_base_url="https://sensitive.example"')
  await assert.rejects(f.run(readInput).done, /自定义服务/)
  writeFileSync(config, 'invalid = [')
  await assert.rejects(f.run(readInput).done, /无法核对/)
  for (const p of [
    { command: null },
    { agent: 'other' },
    { command: { command: join(f.cwd, 'claude.cmd'), args: [] } },
  ])
    await assert.rejects(f.run(readInput, p).done)
  assert.equal(existsSync(join(f.cwd, 'input.json')), false)
})

test('errors and incomplete or oversized responses cannot expose diagnostics or prior messages', async (t) => {
  const f = fixture(t)
  for (const [agent, code, pattern] of [
    [
      'codex',
      String.raw`console.log('{"type":"item.completed","item":{"type":"agent_message","text":"secret"}}')`,
      /未能完成/,
    ],
    [
      'claude',
      String.raw`console.log('{"type":"result","subtype":"error","is_error":true,"result":"401 secret"}')`,
      /登录/,
    ],
    [
      'codex',
      String.raw`console.log('{"type":"turn.failed","error":{"message":"Unknown model: secret"}}')`,
      /Codex CLI.*模型不可用/,
    ],
    ['codex', "console.error('model_not_found secret');process.exitCode=1", /Codex CLI.*模型不可用/],
    ['claude', "console.error('missing credentials secret');process.exitCode=1", /登录/],
    ['codex', "console.error('quota secret');process.exitCode=1", /额度/],
    ['codex', "process.stdout.write('x'.repeat(9*1024*1024))", /8 MiB/],
  ])
    await assert.rejects(
      f.run(readInput + code, { agent }).done,
      (e) => pattern.test(e.message) && !e.message.includes('secret'),
    )
})

test('stopping twice cancels a running CLI and its child', async (t) => {
  const f = fixture(t)
  const job = f.run(
    readInput +
      String.raw`
    import {spawn} from 'node:child_process'
    const child=spawn(process.execPath,['-e','setTimeout(()=>{},20000)'],{windowsHide:true,stdio:'ignore'})
    writeFileSync('child.pid', String(child.pid))
    setInterval(()=>{},500)
  `,
  )
  t.after(job.stop)
  const file = join(f.cwd, 'child.pid')
  let pid
  for (let i = 0; !pid && i < 300; i++) {
    await wait(30)
    if (existsSync(file)) pid = Number(readFileSync(file, 'utf8'))
  }
  assert.ok(Number.isSafeInteger(pid) && pid > 1)
  const stopped = assert.rejects(job.done, /已停止/)
  job.stop()
  job.stop()
  await stopped
  function alive() {
    try {
      process.kill(pid, 0)
      // Some Linux init processes leave a zombie until the next reap.
      if (
        process.platform === 'linux' &&
        /^State:\s*Z/m.test(readFileSync('/proc/' + pid + '/status', 'utf8'))
      )
        return false
      return true
    } catch {
      return false
    }
  }
  for (let i = 0; alive() && i < 200; i++) await wait(30)
  assert.equal(alive(), false)
})
