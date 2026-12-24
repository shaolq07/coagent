// Optional integration smoke. Requires installed Codex and Claude Code CLIs.
// Run from the repository root with node scripts/clients-smoke.mjs.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as wait } from 'node:timers/promises'
import { gunzipSync, zstdDecompressSync } from 'node:zlib'
import { Service } from '../backend/service.mjs'
import { findCli, runCli } from '../backend/runner.mjs'

const base = resolve(tmpdir())
const home = mkdtempSync(join(base, 'coagent-cli-test-'))
const project = join(home, '交接 project')
const outside = join(home, 'outside')
const data = join(home, '.coagent')
const runId = '双向交接-' + randomUUID()
const first = 'codex-first-' + runId
const second = 'claude-second-' + runId
const third = 'codex-third-' + runId
const control = 'codex-outside-' + runId
const noRecall = 'claude-disabled-' + runId
const anotherProject = 'claude-outside-' + runId
// Each value exists only in one side of the synthetic Codex conversation.
// Claude's prompt, the project directory and the turn labels contain neither.
const decision = '首版只支持 CSV，暂不做 Excel。项目代号为青鹭-' + randomUUID()
const reason = '因为旧系统只接收逗号分隔文件。确认编号为白桦-' + randomUUID()
const recall = new Map()
const secret = 'dummy-local-' + randomUUID()
const reviewModel = 'gpt-oss:20b'
const seen = new Map()
const quote = JSON.stringify
const reviews = new Map(
  ['codex', 'claude'].map((agent) => {
    const id = 'review-' + agent + '-' + randomUUID()
    return [
      agent,
      {
        id,
        prompt: [id, '请只读检查「交接项目」。', `请原样引用 "你好" 和 '只读'，保留 & | < >。`].join('\n'),
        reply: '检查通过。\n引用 “你好” 和 “只读” · ' + id,
      },
    ]
  }),
)

function respondCodex(response, answer) {
  const content = [{ type: 'output_text', text: answer, annotations: [] }]
  const item = { type: 'message', id: 'msg_1', role: 'assistant', content, status: 'completed' }
  const result = {
    object: 'response',
    id: 'resp_1',
    status: 'completed',
    output: [item],
    usage: { input_tokens: 25, output_tokens: 8, total_tokens: 33 },
  }
  sendEvents(response, [
    { type: 'response.created', response: { ...result, status: 'in_progress', output: [] } },
    {
      type: 'response.output_item.added',
      output_index: 0,
      item: { ...item, content: [], status: 'in_progress' },
    },
    {
      type: 'response.output_text.delta',
      item_id: item.id,
      output_index: 0,
      content_index: 0,
      delta: answer,
    },
    { type: 'response.output_item.done', output_index: 0, item },
    { type: 'response.completed', response: result },
  ])
}

function respondClaude(response, body, answer) {
  const message = {
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: body.model,
    content: [],
    stop_reason: null,
    stop_sequence: null,
    usage: { input_tokens: 25, output_tokens: 1 },
  }
  if (!body.stream) {
    response.writeHead(200, { 'Content-Type': 'application/json' })
    return response.end(
      quote({ ...message, content: [{ type: 'text', text: answer }], stop_reason: 'end_turn' }),
    )
  }
  sendEvents(response, [
    { type: 'message_start', message },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: answer } },
    { type: 'content_block_stop', index: 0 },
    {
      type: 'message_delta',
      delta: { stop_reason: 'end_turn', stop_sequence: null },
      usage: { output_tokens: 8 },
    },
    { type: 'message_stop' },
  ])
}

function sendEvents(response, events) {
  response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' })
  events.forEach((event, sequence_number) => {
    response.write('event: ' + event.type + '\ndata: ' + quote({ ...event, sequence_number }) + '\n\n')
  })
  response.end()
}

// Keep only booleans about the synthetic markers, never CLI request bodies or headers.
const mock = createServer(async (req, res) => {
  try {
    if (
      (req.headers.authorization && req.headers.authorization !== 'Bearer ' + secret) ||
      (req.headers['x-api-key'] && req.headers['x-api-key'] !== secret)
    ) {
      throw new Error('Unexpected non-fixture authorization')
    }
    const endpoint = req.url.split('?')[0]
    // Codex --oss checks the Ollama inventory before sending a Responses request.
    // Advertise an already-loaded local model so no pull or daemon is needed.
    if (endpoint === '/v1/models' || endpoint === '/api/tags' || endpoint === '/api/version') {
      const inventory = {
        '/v1/models': { object: 'list', data: [{ id: reviewModel, object: 'model' }] },
        '/api/tags': { models: [{ name: reviewModel, model: reviewModel }] },
        '/api/version': { version: '0.20.0' },
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      return res.end(quote(inventory[endpoint]))
    }
    if (endpoint === '/v1/messages/count_tokens') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      return res.end('{"input_tokens":25}')
    }
    if (!['/v1/responses', '/v1/messages'].includes(endpoint)) return res.writeHead(404).end()
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    let bytes = Buffer.concat(chunks)
    if (req.headers['content-encoding'] === 'zstd') bytes = zstdDecompressSync(bytes)
    if (req.headers['content-encoding'] === 'gzip') bytes = gunzipSync(bytes)
    const body = JSON.parse(bytes)
    const codex = endpoint === '/v1/responses'
    const prompt = quote(codex ? body.input : body.messages)
    const review = reviews.get(codex ? 'codex' : 'claude')
    if (prompt.includes(review.id)) {
      seen.set(review.id, {
        exact: prompt.includes(quote(review.prompt).slice(1, -1)),
        memory: quote(body).includes('[CoAgent:memory]'),
        localModel: !codex || body.model === reviewModel,
      })
      return codex ? respondCodex(res, review.reply) : respondClaude(res, body, review.reply)
    }
    const turn = (codex ? [control, third, first] : [anotherProject, noRecall, second]).find((id) =>
      prompt.includes(id),
    )
    if (turn) {
      const peer = turn === third || turn === control ? second : first
      const text = quote([body.input, body.messages, body.system, body.instructions])
      // Observe the first model request for this fresh turn, before any
      // tool calls or further messages could have supplied the information.
      if (!codex && !recall.has(turn)) {
        recall.set(turn, {
          marker: text.includes('[CoAgent:memory]'),
          decision: text.includes(decision),
          reason: text.includes(reason),
        })
      }
      seen.set(turn, {
        marker: text.includes('[CoAgent:memory]'),
        question: text.includes('question-' + peer),
        answer: text.includes('reply-' + peer),
      })
    }
    const answer = turn ? 'reply-' + turn + (turn === first ? ' ' + reason : '') : 'ok'
    if (codex) respondCodex(res, answer)
    else respondClaude(res, body, answer)
  } catch {
    res.writeHead(400).end('Fixture request rejected')
  }
})

// An allowlist keeps inherited provider credentials, profiles and NODE_OPTIONS out
// of both clients. A dead proxy prevents background services using system endpoints.
function testEnvironment(url) {
  const env = {}
  for (const key of [
    'PATH',
    'PATHEXT',
    'SystemRoot',
    'COMSPEC',
    'WINDIR',
    'ProgramFiles',
    'ProgramFiles(x86)',
    'ProgramW6432',
    'SystemDrive',
    'NUMBER_OF_PROCESSORS',
    'PROCESSOR_ARCHITECTURE',
  ]) {
    if (process.env[key]) env[key] = process.env[key]
  }
  Object.assign(env, {
    HOME: home,
    USERPROFILE: home,
    COAGENT_HOME: home,
    COAGENT_DATA: data,
    CODEX_HOME: join(home, '.codex'),
    CLAUDE_CONFIG_DIR: join(home, '.claude'),
    HTTP_PROXY: 'http://127.0.0.1:1',
    HTTPS_PROXY: 'http://127.0.0.1:1',
    ALL_PROXY: 'http://127.0.0.1:1',
    NO_PROXY: 'localhost,127.0.0.1',
    DISABLE_AUTOUPDATER: '1',
    DISABLE_TELEMETRY: '1',
    DISABLE_ERROR_REPORTING: '1',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
    ANTHROPIC_BASE_URL: url,
    ANTHROPIC_API_KEY: secret,
    OPENAI_BASE_URL: url + '/v1',
    OPENAI_API_KEY: secret,
    TERM: 'dumb',
    NO_COLOR: '1',
    LANG: 'C.UTF-8',
  })
  for (const key of [
    'LOCALAPPDATA',
    'APPDATA',
    'TMP',
    'TEMP',
    'TMPDIR',
    'XDG_CACHE_HOME',
    'XDG_CONFIG_HOME',
    'XDG_DATA_HOME',
    'XDG_STATE_HOME',
  ]) {
    env[key] = join(home, key)
    mkdirSync(env[key])
  }
  return env
}

function run(exe, argv, options, onMessage) {
  return new Promise((done, fail) => {
    const child = spawn(exe, argv, { ...options, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    const deadline = setTimeout(() => {
      child.kill()
      fail(Error('CLI timed out'))
    }, 35_000)
    let errors = '',
      stdout = ''
    child.stderr.on('data', (chunk) => {
      errors = (errors + chunk).slice(-1500)
    })
    child.on('error', fail)
    child.on('close', (code) => {
      clearTimeout(deadline)
      if (code) {
        const reason = (errors + '\n' + stdout)
          .replaceAll(home, '<fixture>')
          .replaceAll(secret, '<dummy>')
          .trim()
          .slice(-650)
        fail(Error('CLI exit ' + code + ' ' + reason))
      } else done()
    })
    if (!onMessage) {
      child.stdin.end()
      child.stdout.on('data', (chunk) => {
        stdout = (stdout + chunk).slice(-800)
      })
      return
    }
    const send = (message) => child.stdin.write(quote(message) + '\n')
    createInterface({ input: child.stdout }).on('line', (line) => {
      try {
        const message = JSON.parse(line)
        if (message.id) onMessage(message, send, () => child.stdin.end())
      } catch (error) {
        child.kill()
        fail(error)
      }
    })
    send({
      id: 1,
      method: 'initialize',
      params: {
        clientInfo: { name: 'coagent-test', title: 'CoAgent Test', version: '1' },
        capabilities: { experimentalApi: true },
      },
    })
  })
}

async function trustFixtureHooks(options, command, verify = false) {
  let approved = ''
  await run('codex', ['app-server', '--stdio'], options, (message, send, finish) => {
    assert.ok(!message.error, 'Codex app-server could not list hooks')
    if (message.id === 1) {
      assert.equal(resolve(message.result.codexHome), options.env.CODEX_HOME)
      send({ method: 'initialized' })
      send({ id: 2, method: 'hooks/list', params: { cwds: [project] } })
    } else if (message.id === 2) {
      const hooks = message.result.data[0].hooks
      const expected = ['sessionStart', 'stop', 'userPromptSubmit']
      assert.deepEqual(hooks.map((h) => h.eventName).sort(), expected)
      for (const hook of hooks) {
        if (verify) assert.equal(hook.trustStatus, 'trusted')
        assert.equal(hook.source, 'user')
        assert.equal(hook.sourcePath, join(options.env.CODEX_HOME, 'hooks.json'))
        assert.equal(hook.command, command)
        assert.match(hook.currentHash, /^sha256:[a-f0-9]{64}$/)
        approved +=
          '\n[hooks.state.' + quote(hook.key) + ']\ntrusted_hash = ' + quote(hook.currentHash) + '\n'
      }
      finish()
    }
  })
  assert.ok(approved, 'No fixture hooks available')
  if (!verify) appendFileSync(join(options.env.CODEX_HOME, 'config.toml'), approved)
}

function claudeCommand() {
  if (process.platform !== 'win32') return ['claude']
  for (const dir of process.env.PATH.split(delimiter).filter(isAbsolute)) {
    if (existsSync(join(dir, 'claude.exe'))) return [join(dir, 'claude.exe')]
    const js = join(dir, 'node_modules/@anthropic-ai/claude-code/cli.js')
    if (existsSync(join(dir, 'claude.cmd')) && existsSync(js)) return [process.execPath, js]
  }
  throw Error('Claude Code CLI was not found')
}

async function checkReadOnlyRunner({ cwd, env }, url) {
  // Use clean CLI profiles separate from the hook-enabled test accounts.
  // --ignore-user-config skips the fixture's custom model provider. Use the
  // built-in OSS route. The allowlist, dummy keys and dead proxies stay in force.
  const isolated = {
    ...env,
    CODEX_HOME: join(home, 'review-codex'),
    CLAUDE_CONFIG_DIR: join(home, 'review-claude'),
  }
  mkdirSync(isolated.CODEX_HOME)
  mkdirSync(isolated.CLAUDE_CONFIG_DIR)
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/)
  assert.equal(isolated.ANTHROPIC_BASE_URL, url)
  assert.equal(isolated.OPENAI_BASE_URL, url + '/v1')
  for (const [agent, review] of reviews) {
    const cli = findCli(agent, isolated)
    assert.ok(cli, agent + ' CLI was not found by the runner')
    const args = [...cli.args]
    const profile = { ...isolated }
    if (agent === 'codex') {
      args.push('--oss', '--local-provider', 'ollama', '--model', reviewModel)
      profile.CODEX_OSS_BASE_URL = url + '/v1'
      profile.CODEX_OSS_PORT = new URL(url).port
      profile.OLLAMA_HOST = url
      if (process.platform === 'win32') profile.PATH = join(profile.SystemRoot, 'System32')
    } else args.push('--model', 'sonnet', '--max-turns', '1')
    console.log('Checking', agent, 'read-only runner with the loopback provider')
    let reported = false
    const job = runCli({
      agent,
      cwd,
      prompt: review.prompt,
      env: profile,
      command: { command: cli.command, args },
      onProgress: (status) => {
        if (typeof status === 'string' && status.trim()) reported = true
      },
    })
    const deadline = setTimeout(() => job.stop(), 35000)
    try {
      const reply = await job.done
      assert.deepEqual(
        seen.get(review.id),
        { exact: true, memory: false, localModel: true },
        agent + ' runner did not preserve stdin',
      )
      assert.ok(reply === review.reply, agent + ' runner failed to return the exact multiline reply')
      assert.ok(reported, agent + ' runner did not report progress')
    } finally {
      clearTimeout(deadline)
    }
  }
  console.log('PASS Both read-only clients preserved multiline Chinese input, quotes and replies.')
}

let service
try {
  mkdirSync(project)
  mkdirSync(outside)
  await new Promise((ok, fail) => mock.once('error', fail).listen(0, '127.0.0.1', ok))
  const url = 'http://127.0.0.1:' + mock.address().port
  const options = { cwd: project, env: testEnvironment(url) }
  service = new Service(data, home)
  if (process.argv.includes('--packaged')) {
    const directory = resolve(
      process.env.COAGENT_TEST_PACKAGE ||
        join('release', 'v' + JSON.parse(readFileSync('package.json', 'utf8')).version, 'CoAgent'),
    )
    const bin = join(directory, 'node.exe'),
      entry = join(directory, 'backend', 'main.mjs')
    assert.ok(existsSync(bin) && existsSync(entry))
    service.command = (agent) =>
      [bin, '--disable-warning=ExperimentalWarning', entry, 'hook', agent, data, home]
        .map((value) => '"' + value.replaceAll('\\', '/') + '"')
        .join(' ')
  }
  const { group } = service.configure({
    name: 'local CLI test',
    members: ['codex', 'claude'],
    scope: 'custom',
    roots: [project],
    live: true,
    inject: true,
    history: false,
  })
  while (service.sync.running) await wait(20)
  writeFileSync(
    join(options.env.CODEX_HOME, 'config.toml'),
    [
      'model_provider = "local_fixture"',
      'model = "gpt-5.4"',
      'cli_auth_credentials_store = "file"',
      '[analytics]',
      'enabled = false',
      '[model_providers.local_fixture]',
      'name = "CoAgent local test"',
      'base_url = "' + url + '/v1"',
      'wire_api = "responses"',
      'request_max_retries = 0',
      'stream_max_retries = 0',
      'stream_idle_timeout_ms = 10000',
      '',
    ].join('\n'),
    { flag: 'wx' },
  )
  const launch = service.command('codex')
  const command =
    process.platform === 'win32'
      ? '& ' +
        launch
          .slice(1, -1)
          .split('" "')
          .map((s) => "'" + s.replaceAll("'", "''") + "'")
          .join(' ')
      : launch
          .slice(1, -1)
          .split('" "')
          .map((s) => "'" + s.replaceAll("'", "'\\''") + "'")
          .join(' ')
  await trustFixtureHooks(options, command)
  await trustFixtureHooks(options, command, true)
  const codex = (id, cwd = project) =>
    run(
      'codex',
      [
        'exec',
        '--ephemeral',
        '--skip-git-repo-check',
        '--sandbox',
        'read-only',
        '--json',
        'question-' + id + (id === first ? ' ' + decision : ''),
      ],
      { ...options, cwd },
    )
  const [exe, ...args] = claudeCommand()
  const claude = (id, cwd = project) =>
    run(
      exe,
      [
        ...args,
        '-p',
        '--strict-mcp-config',
        '--setting-sources',
        'user',
        '--no-session-persistence',
        '--max-turns',
        '1',
        '--model',
        'sonnet',
        'question-' + id + ' 上一轮确定了什么方案？为什么？',
      ],
      { ...options, cwd },
    )
  for (const [client, turn] of [
    ['codex', first],
    ['claude', second],
    ['codex', third],
  ]) {
    console.log('Running', client, 'with the loopback provider')
    await (client === 'codex' ? codex(turn) : claude(turn))
    assert.equal(readdirSync(project).length, 0, 'The handoff must not depend on project files')
    const memory = service.store.list({ agent: client }).items.filter((item) => item.source === 'hook')
    assert.ok(
      memory.some((row) => row.role === 'user' && row.body.includes('question-' + turn)),
      client + ' prompt hook failed',
    )
    assert.ok(
      memory.some((row) => row.role === 'assistant' && row.body.includes('reply-' + turn)),
      client + ' stop hook failed',
    )
    assert.ok(seen.has(turn), client + ' did not send the expected model request')
    if (turn === first) assert.equal(seen.get(turn).marker, false)
    else
      assert.deepEqual(
        seen.get(turn),
        { marker: true, question: true, answer: true },
        client + ' handoff failed',
      )
  }
  assert.deepEqual(recall.get(second), { marker: true, decision: true, reason: true })
  console.log(
    'PASS Empty project: a fresh Claude request contained both the Codex decision and its rationale.',
  )
  console.log('Checking a project outside the group')
  await codex(control, outside)
  assert.deepEqual(seen.get(control), { marker: false, question: false, answer: false })
  assert.equal(service.store.list({ query: control }).total, 0)
  await claude(anotherProject, outside)
  const absent = { marker: false, decision: false, reason: false }
  assert.deepEqual(recall.get(anotherProject), absent)
  assert.equal(service.store.list({ query: anotherProject }).total, 0)
  service.configure({ ...group, inject: false })
  while (service.sync.running) await wait(20)
  assert.ok(service.store.list({ agent: 'codex', query: decision }).total > 0)
  await claude(noRecall)
  assert.deepEqual(recall.get(noRecall), absent)
  assert.equal(readdirSync(project).length, 0)
  console.log(
    'PASS Neither the outside project nor the same project with auto-load disabled received the decision.',
  )
  service.configure(group)
  while (service.sync.running) await wait(20)
  await checkReadOnlyRunner(options, url)
  service.configure({ id: group.id }, true)
  assert.equal(service.store.list().total, 0)
  console.log('PASS Codex → Claude Code → Codex. Prompts and replies stayed in the selected project.')
} finally {
  service?.close()
  mock.closeAllConnections()
  mock.close()
  if (dirname(home) === base && home.startsWith(join(base, 'coagent-cli-test-'))) {
    await rm(home, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 })
  }
}
