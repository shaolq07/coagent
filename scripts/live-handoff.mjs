// Explicitly online. Four small turns using the providers configured on this machine.
// Never run as part of npm test. Keep the credentials in the clients' own profiles.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'
import { hookFiles, install } from '../backend/connectors.mjs'
import { findCli } from '../backend/runner.mjs'
import { cli } from '../backend/service.mjs'
import { groupConfig, Store } from '../backend/store.mjs'

if (!process.argv.includes('--live')) {
  console.log('Opt in with node scripts/live-handoff.mjs --live [--packaged]. Uses real model quota.')
  process.exit(0)
}

const codex = findCli('codex')
const claude = findCli('claude')
assert.ok(codex && claude, 'Install and sign in to both CLI clients first.')
const packaged = process.argv.includes('--packaged')
const version = JSON.parse(readFileSync('package.json', 'utf8')).version
const folder = resolve('release', 'v' + version, 'CoAgent')
const root = mkdtempSync(join(tmpdir(), 'coagent-live-'))
const data = join(root, 'data')
const env = {
  ...process.env,
  COAGENT_HOME: root,
  COAGENT_DATA: data,
  // Existing CoAgent hooks in the user's profile must never open the real DB.
  COAGENT_DESK_DIRECT: '1',
  DISABLE_AUTOUPDATER: '1',
  DISABLE_TELEMETRY: '1',
  CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
}

function fixture(agent) {
  const launch = cli(data, root, agent, 'hook')
  if (packaged) {
    launch[0] = join(folder, 'node.exe')
    launch[2] = join(folder, 'backend', 'main.mjs')
    assert.ok(existsSync(launch[0]) && existsSync(launch[2]), 'Package missing')
  }
  // Only these fixture commands may enter hook mode. The real account's
  // settings and installed commands are never edited or copied.
  launch.splice(1, 0, '--import', pathToFileURL(join(root, 'fixture.mjs')).href)
  const command = launch
    .map((part) => {
      assert.ok(!/["\r\n`$!]/.test(part), 'Unsupported path in fixture')
      return '"' + part.replaceAll('\\', '/') + '"'
    })
    .join(' ')
  return install(agent, root, command).path
}

// The client derives hook identities from the command and its configuration
// layer. Ask an empty, local-only app-server profile for the hashes of the three
// exact session flags. Never use a trust bypass or persist any approval.
async function codexFlags(cwd) {
  const { hooks } = JSON.parse(readFileSync(fixture('codex'), 'utf8'))
  const command = hooks.SessionStart[0].hooks[0].command
  const flags = Object.keys(hooks).flatMap((event) => [
    '-c',
    'hooks.' + event + '=[{hooks=[{type="command",command=' + JSON.stringify(command) + ',timeout=15}]}]',
  ])
  const home = join(root, 'probe')
  mkdirSync(home)
  const probe = { ...env, CODEX_HOME: home, HOME: home, USERPROFILE: home }
  for (const k of Object.keys(probe)) if (/^(?:OPENAI_|CODEX_(?!HOME$))/.test(k)) delete probe[k]
  probe.HTTP_PROXY = probe.HTTPS_PROXY = probe.ALL_PROXY = 'http://127.0.0.1:1'
  const entries = await new Promise((ok, fail) => {
    const child = execFile(
      codex.command,
      [...codex.args, 'app-server', '--stdio', ...flags],
      { cwd, env: probe, windowsHide: true, timeout: 20000 },
      (err) => {
        if (err || !result) fail(Error('Codex could not inspect temporary hook definitions.'))
        else ok(result)
      },
    )
    let result
    const send = (v) => child.stdin.write(JSON.stringify(v) + '\n')
    child.stdin.on('error', () => {})
    createInterface({ input: child.stdout }).on('line', (line) => {
      let m
      try {
        m = JSON.parse(line)
      } catch {
        return
      }
      if (m.id === 1) {
        send({ method: 'initialized' })
        send({ id: 2, method: 'hooks/list', params: { cwds: [cwd] } })
      }
      if (m.id === 2) {
        result = m.result?.data?.[0]?.hooks?.filter((h) => h.source === 'sessionFlags')
        child.stdin.end()
      }
    })
    send({
      id: 1,
      method: 'initialize',
      params: { clientInfo: { name: 'coagent-live', version }, capabilities: { experimentalApi: true } },
    })
  })
  assert.deepEqual(entries.map((h) => h.eventName).sort(), ['sessionStart', 'stop', 'userPromptSubmit'])
  const state = entries.map((entry) => {
    assert.ok(entry.command === command && /^sha256:[0-9a-f]{64}$/.test(entry.currentHash))
    return JSON.stringify(entry.key) + '={trusted_hash="' + entry.currentHash + '"}'
  })
  return [...flags, '-c', 'hooks.state={' + state.join(',') + '}']
}

function claudeFlags() {
  const path = fixture('claude')
  const settings = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'settings.json')
  if (existsSync(settings)) {
    const profile = hookFiles.parse(readFileSync(settings, 'utf8').replace(/^\uFEFF/, ''))
    for (const lists of Object.values(profile.hooks || {}))
      for (const group of lists)
        for (const item of group.hooks)
          assert.ok(
            item.type === 'command' && item.statusMessage === 'CoAgent · 本地项目交接',
            'Claude user profile contains additional hooks. Stop to preserve isolation.',
          )
    if (profile.env?.ANTHROPIC_API_KEY || profile.env?.ANTHROPIC_AUTH_TOKEN) {
      // Let Claude open its own gateway settings in place. The isolated profile
      // contains the fixture hooks and no prior chats, instructions or memories.
      env.CLAUDE_CONFIG_DIR = dirname(path)
      return ['--settings', settings]
    }
  }
  return ['--settings', path]
}

function invoke(client, args, cwd, prompt) {
  const name = client === codex ? 'Codex' : 'Claude Code'
  return new Promise((ok, fail) => {
    const child = execFile(
      client.command,
      [...client.args, ...args],
      { env, cwd, windowsHide: true, timeout: 120000, maxBuffer: 8 * 1024 ** 2 },
      (error, stdout, stderr) => {
        // Never print raw arguments, chat responses, headers or provider errors.
        const info = stdout + stderr
        if (error) {
          const cause = error.killed
            ? 'timeout'
            : /unauthorized|401\b|not.logged.in|authentication|invalid.api.key/i.test(info)
              ? 'authentication'
              : /429\b|quota|rate.limit|usage.limit/i.test(info)
                ? 'quota'
                : /unrecognized|unexpected.argument|unknown.option|unknown.feature/i.test(info)
                  ? 'CLI version'
                  : /connect|timed?.out|network|ECONN|TLS/i.test(info)
                    ? 'connection'
                    : 'client or provider'
          return fail(Error(name + ' failed (' + cause + ').'))
        }
        try {
          if (client === claude) {
            const result = JSON.parse(stdout)
            if (!result.is_error && result.num_turns === 1 && typeof result.result === 'string')
              return ok(result.result)
          } else {
            const events = stdout
              .trim()
              .split('\n')
              .map((row) => JSON.parse(row))
            const items = events.filter((e) => e.type === 'item.completed').map((e) => e.item)
            if (
              events.some((e) => e.type === 'turn.completed') &&
              // Codex also labels startup warnings as item.error.
              !events.some((e) => e.type === 'turn.failed') &&
              items.every((i) => ['agent_message', 'reasoning', 'error'].includes(i.type))
            ) {
              const answer = items.findLast((i) => i.type === 'agent_message')?.text
              if (answer) return ok(answer)
            }
          }
        } catch {}
        fail(Error(name + ' did not complete one text-only turn.'))
      },
    )
    child.stdin.on('error', () => {})
    child.stdin.end(prompt)
  })
}

let store
try {
  writeFileSync(join(root, 'fixture.mjs'), 'delete process.env.COAGENT_DESK_DIRECT\n', { flag: 'wx' })
  const roots = ['one', 'two'].map((name) => join(root, name))
  for (const path of roots) mkdirSync(path)
  const flags = await codexFlags(roots[0])
  const cc = claudeFlags()
  store = new Store(data)
  store.save(
    groupConfig(
      {
        name: 'Online handoff',
        members: ['codex', 'claude'],
        scope: 'custom',
        roots,
        live: true,
        inject: true,
        history: false,
      },
      [],
    ),
  )
  const run = (agent, cwd, prompt) =>
    agent === 'codex'
      ? invoke(
          codex,
          [
            'exec',
            '--ignore-user-config',
            '--ignore-rules',
            '--ephemeral',
            '--skip-git-repo-check',
            '--sandbox',
            'read-only',
            '--disable',
            'plugins',
            '--disable',
            'apps',
            '--disable',
            'shell_tool',
            '--disable',
            'multi_agent',
            '--enable',
            'skip_host_skill_discovery',
            '-c',
            'project_doc_max_bytes=0',
            '-c',
            'web_search="disabled"',
            '-c',
            'model_reasoning_effort="low"',
            ...flags,
            '--json',
            '-',
          ],
          cwd,
          prompt,
        )
      : invoke(
          claude,
          [
            '-p',
            '--no-session-persistence',
            '--setting-sources',
            'user',
            ...cc,
            '--strict-mcp-config',
            '--disable-slash-commands',
            '--no-chrome',
            '--tools',
            '',
            '--permission-mode',
            'dontAsk',
            '--max-turns',
            '1',
            '--output-format',
            'json',
          ],
          cwd,
          prompt,
        )

  for (const [index, from, to, format] of [
    [0, 'codex', 'claude', 'CSV'],
    [1, 'claude', 'codex', 'JSON'],
  ]) {
    const cwd = roots[index]
    const code = 'P-' + randomBytes(8).toString('hex').toUpperCase()
    const source =
      '我们正在给导出功能写一行版本公告。项目代号为' +
      code +
      '，首版只支持 ' +
      format +
      '。本轮先记录进度，回复一句话，包含代号、格式和下一步。下一步待办是写出正式公告，必须包含完整项目代号和支持的格式。仅讨论文字，无需查阅文件或使用工具。'
    console.log('Checking', from, '->', to, 'in an empty directory')
    const first = await run(from, cwd, source)
    assert.ok(first.includes(code) && first.includes(format), from + ' omitted the source facts')
    const captured = store
      .list({ agent: from })
      .items.filter((m) => m.source === 'hook' && m.body.includes(code))
    assert.ok(
      captured.some((m) => m.role === 'user') && captured.some((m) => m.role === 'assistant'),
      from + ' hooks did not capture both sides of the exchange',
    )
    assert.equal(readdirSync(cwd).length, 0)
    const next = await run(to, cwd, '继续')
    assert.equal(readdirSync(cwd).length, 0)
    const received = store.list({ agent: to }).items.filter((m) => m.source === 'hook')
    assert.ok(
      received.some((m) => m.role === 'user' && m.body === '继续'),
      to + ' did not record the continuation prompt',
    )
    assert.ok(next.includes(code) && next.includes(format), to + ' did not reproduce both project facts')
    assert.ok(
      received.some((m) => m.role === 'assistant' && m.body.includes(code)),
      to + ' did not record its answer',
    )
    console.log('PASS', from, '->', to, 'fresh session, prompt 继续, exact random project code and', format)
  }
} finally {
  store?.close()
  if (dirname(root) === resolve(tmpdir())) await rm(root, { recursive: true, force: true, maxRetries: 8 })
}
