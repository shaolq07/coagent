import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { parse } from 'yaml'
import { prepareDshDirect, shouldRetryDshAccount } from '../backend/dsh-direct.mjs'
import { findCli, runCli } from '../backend/runner.mjs'

const win = process.platform === 'win32'
const missing =
  'dsh: MISSING_CREDENTIAL: llm-deepseek: no API key for provider route "deepseek-official"; store DEEPSEEK_API_KEY through the credentials service (the web Models page writes it), or export DEEPSEEK_API_KEY in the launching environment'

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'coagent DSH 中文-'))
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }))
  return root
}

test('ignores unrelated dsh binaries and command wrappers, recognizes the npm launcher', (t) => {
  const dir = fixture(t)
  const env = { PATH: dir }
  writeFileSync(join(dir, win ? 'dsh.exe' : 'dsh'), 'distributed shell', { mode: 0o755 })
  writeFileSync(join(dir, 'dsh.cmd'), 'exit 1')
  assert.equal(findCli('dsh', env), null)
  const entry = join(dir, 'node_modules/@deepseek-ai/dsh/lib/bin.js')
  mkdirSync(dirname(entry), { recursive: true })
  writeFileSync(entry, '')
  assert.deepEqual(findCli('dsh', env), { command: process.execPath, args: [entry] })
})

test(
  'finds the Windows Desktop CLI without PATH and never invokes its batch wrapper',
  { skip: !win },
  (t) => {
    const root = fixture(t)
    const env = { LOCALAPPDATA: root }
    const install = join(root, 'Programs/DeepSeek Harness')
    const cli = join(install, 'resources/runtime/cli/bin')
    const exe = join(install, 'DeepSeek Harness.exe')
    const archive = join(install, 'resources/app.asar')
    mkdirSync(cli, { recursive: true })
    writeFileSync(exe, '')
    writeFileSync(archive, '')
    assert.equal(findCli('dsh', env), null)
    writeFileSync(
      join(cli, 'dsh.cmd'),
      'set "ELECTRON_RUN_AS_NODE=1"\r\n"%~dp0dsh-desktop-host\\lib\\cli.js"',
    )
    const found = findCli('dsh', env)
    assert.deepEqual(found, findCli('dsh', { PATH: cli }))
    assert.equal(found.command, exe)
    assert.equal(found.env.ELECTRON_RUN_AS_NODE, '1')
    assert.deepEqual(found.args, [
      '--expose-internals',
      join(archive, 'dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js'),
    ])
    assert.equal(found.desktop, true)
  },
)

test('the Desktop overlay binds a project without loading its .env and denies mutation tools', (t) => {
  const cwd = fixture(t)
  writeFileSync(join(cwd, '.env'), 'DEEPSEEK_BASE_URL=invalid')
  const command = { desktop: true, args: ['cli.js'], env: { ELECTRON_RUN_AS_NODE: '1' } }
  const launch = prepareDshDirect(command, { DSH_PERMISSION_MODE: 'workspace-write' }, cwd)
  t.after(launch.cleanup)
  const patch = join(launch.cwd, 'coagent.yml')
  assert.deepEqual(launch.args, ['cli.js', '--profile', 'headless', '--patch', patch, '-'])
  assert.notEqual(launch.cwd, cwd)
  assert.equal(launch.env.DSH_PERMISSION_MODE, 'read-only')
  assert.equal(launch.env.DSH_TOOLS_MODE, 'native')
  assert.equal(launch.env.COAGENT_DSH_WORKSPACE, cwd)
  assert.equal(launch.env.ELECTRON_RUN_AS_NODE, '1')
  const body = readFileSync(patch, 'utf8')
  assert.ok(!body.includes(cwd))
  const rows = parse(body.replaceAll('!!js ', ''))
  const byId = Object.fromEntries(rows.map((row) => [row.id, row]))
  assert.equal(byId['agent-default-model'], undefined)
  for (const name of ['credentials', 'authorization', 'deepseek-account'])
    assert.equal(byId[name].disabled, false)
  assert.equal(byId.permission.config.defaultPreset, 'read-only')
  assert.deepEqual(byId.permission.config.presets, {
    'read-only': { sandbox: 'read-only', approval: 'never' },
  })
  assert.equal(byId.approval.config.policy, 'never')
  assert.equal(byId['sandbox-policy'].config.mode, 'read-only')
  assert.equal(byId['fs-sandbox'].config.cwd, 'process.env.COAGENT_DSH_WORKSPACE')
  assert.deepEqual(byId['tool-fs'].config, { read: true, readImage: true, write: false, edit: false })
  for (const name of [
    'tool-pwsh',
    'tool-bash',
    'tool-web',
    'tool-subagent',
    'tool-workflow',
    'tool-jobs',
    'tool-skill',
  ])
    assert.equal(byId[name].disabled, true)
  launch.cleanup()
  assert.equal(existsSync(launch.cwd), false)
  assert.equal(existsSync(join(cwd, '.env')), true)
  assert.ok(prepareDshDirect(command, { DSH_HOME: './relative' }, cwd).error)
  assert.ok(prepareDshDirect(command, {}, join(cwd, 'missing')).error)
})

test('only a missing official API key on Desktop can select the stored account once', () => {
  const command = { desktop: true }
  assert.ok(shouldRetryDshAccount(command, missing, {}))
  assert.ok(!shouldRetryDshAccount({}, missing, {}))
  assert.ok(!shouldRetryDshAccount({ ...command, dshAccount: true }, missing, {}))
  assert.ok(!shouldRetryDshAccount(command, missing, { DEEPSEEK_BASE_URL: 'custom' }))
  assert.ok(!shouldRetryDshAccount(command, 'network error\n' + missing, {}))
  for (const detail of ['401 Unauthorized', '429', 'timeout', missing.replace('deepseek-official', 'custom')])
    assert.ok(!shouldRetryDshAccount(command, detail, {}))
})

test('Desktop preflight can fall back to its account, preserves stdin, and cleans both temporary overlays', async (t) => {
  const cwd = fixture(t)
  const log = join(cwd, 'launches')
  const prompt = '复核 **项目**\n--help & "hi"'
  const app = join(cwd, 'mock.mjs')
  writeFileSync(
    app,
    `
    import { readFileSync, appendFileSync } from 'node:fs'
    const patch = readFileSync(process.argv[process.argv.indexOf('--patch') + 1], 'utf8')
    const account = patch.includes('provider: deepseek-account')
    const input = readFileSync(0, 'utf8')
    appendFileSync(process.env.LOG, JSON.stringify({ cwd: process.cwd(), input, account }) + '\\n')
    if (account) console.log('**回复**')
    else {
      console.error(${JSON.stringify(missing)})
      process.exitCode = 1
    }
  `,
  )
  const { done } = runCli({
    agent: 'dsh',
    cwd,
    prompt,
    command: { command: process.execPath, args: [app], desktop: true },
    env: { SystemRoot: process.env.SystemRoot, LOG: log },
  })
  assert.equal(await done, '**回复**')
  const rows = readFileSync(log, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  assert.deepEqual(
    rows.map((row) => row.account),
    [false, true],
  )
  for (const row of rows) {
    assert.equal(row.input, prompt)
    assert.equal(existsSync(row.cwd), false)
  }
})
