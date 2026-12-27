import { spawn } from 'node:child_process'
import { accessSync, constants, existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, delimiter, dirname, isAbsolute, join, relative } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { parse } from 'smol-toml'
import { extraCli } from './extra-cli.mjs'
import { moreCli } from './more-cli.mjs'
import { agyCli } from './agy-direct.mjs'
import { reviewCli } from './review-cli.mjs'
import { findDshDesktop, prepareDshDirect, shouldRetryDshAccount } from './dsh-direct.mjs'
const adapters = Object.assign(Object.create(null), extraCli, moreCli, agyCli, reviewCli)

const win = process.platform === 'win32'
const limit = 8 * 1024 * 1024
const timeout = 5 * 60 * 1000
export const supportsDirectReply = (agent) =>
  typeof agent === 'string' && (agent === 'codex' || agent === 'claude' || !!adapters[agent])
const argv = {
  codex: [
    'exec',
    '--ignore-user-config',
    '--ignore-rules',
    '--disable',
    'hooks',
    '--disable',
    'plugins',
    '-c',
    'approval_policy="never"',
    '-c',
    'web_search="disabled"',
    '--sandbox',
    'read-only',
    '--ephemeral',
    '--skip-git-repo-check',
    '--json',
    '-',
  ],
  claude: [
    '-p',
    '--no-session-persistence',
    '--setting-sources',
    'user',
    '--settings',
    '{"disableAllHooks":true}',
    '--strict-mcp-config',
    '--disable-slash-commands',
    '--no-chrome',
    '--tools',
    'Read,Glob,Grep',
    '--permission-mode',
    'dontAsk',
    '--output-format',
    'stream-json',
    '--verbose',
  ],
}

function file(path, mode) {
  try {
    if (!statSync(path, { throwIfNoEntry: false })?.isFile()) return false
    accessSync(path, mode)
    return true
  } catch {
    return false
  }
}

// Keep the initial scan and the per-send lookup on the same search paths.
// GUI launchers often inherit an older PATH than the user's terminal.
function profileDirs(env) {
  const home = win ? env.USERPROFILE : env.HOME
  return {
    home,
    app: win && (localDir(env.LOCALAPPDATA) ? env.LOCALAPPDATA : home && join(home, 'AppData/Local')),
    roaming: win && (localDir(env.APPDATA) ? env.APPDATA : home && join(home, 'AppData/Roaming')),
  }
}

function localDir(path) {
  // Ignore empty, drive-relative and network PATH entries. Looking up a
  // disconnected share synchronously can stall the whole local service.
  return typeof path === 'string' && (win ? /^[A-Za-z]:[\\/]/.test(path) : /^\/(?!\/)/.test(path))
}

export function cliDirectories(agent, env, { home, app, roaming } = profileDirs(env)) {
  const dirs = (env.PATH || env.Path || '').split(delimiter).map((s) => s.trim().replace(/^"(.+)"$/, '$1'))
  if (localDir(app)) {
    const fixed = adapters[agent]?.locations?.({ LOCALAPPDATA: app }) ?? []
    dirs.unshift(...fixed.map((file) => dirname(file)))
    if (agent === 'codex') dirs.push(join(app, 'Programs/OpenAI/Codex/bin'))
  }
  if (localDir(roaming)) dirs.push(join(roaming, 'npm'))
  if (localDir(home)) {
    dirs.push(join(home, '.local/bin'))
    const homeBin =
      agent === 'opencode' || agent === 'cursor' ? '.' + agent + '/bin' : adapters[agent]?.homeBin
    if (homeBin) dirs.push(join(home, homeBin))
    for (const path of ['.bun/bin', '.npm-global/bin', '.cargo/bin']) dirs.push(join(home, path))
    if (app) dirs.push(join(home, 'scoop/shims'))
  }
  if (localDir(app)) dirs.push(join(app, 'Microsoft/WinGet/Links'), join(app, 'Microsoft/WindowsApps'))
  if (process.platform === 'darwin' && env === process.env) dirs.push('/opt/homebrew/bin', '/usr/local/bin')
  // Desktop installations can include a namesake GUI executable. Prefer
  // their actual CLI directory over opening a window and waiting for stdin.
  function candidate(dir) {
    if (!localDir(dir)) return false
    if (!win || (agent !== 'claude' && agent !== 'codex') || basename(dir).toLowerCase() !== agent)
      return true
    return !/^(?:Programs|Program Files(?: \(x86\))?|OpenAI)$/i.test(basename(dirname(dir)))
  }
  return [...new Set(dirs.filter(candidate))]
}

export function cliModules(agent) {
  if (agent === 'codex') return ['node_modules/@openai/codex/bin/codex.js']
  if (agent === 'claude') return ['node_modules/@anthropic-ai/claude-code/cli.js']
  return adapters[agent]?.modules || []
}

// Resolve before changing cwd. Never pass a shell, a bare command, or a .cmd
// wrapper to spawn. On Windows launch known npm JS entry points with our Node.
export function findCli(agent, env = process.env) {
  if (!supportsDirectReply(agent)) return null
  const adapter = adapters[agent]
  const modules = win ? cliModules(agent) : []
  for (const dir of cliDirectories(agent, env)) {
    if (adapter?.resolve) {
      const match = adapter.resolve(dir, env)
      if (match) return match
      continue
    }
    for (const bin of adapter?.bins || [agent]) {
      const native = join(dir, bin + (win ? '.exe' : ''))
      if (file(native, constants.X_OK)) return { command: native, args: [] }
    }
    for (const module of modules) {
      const entry = join(dir, module)
      if (file(entry, constants.R_OK)) return { command: process.execPath, args: [entry] }
    }
  }
  if (agent !== 'dsh' || !win) return null
  const { app } = profileDirs(env)
  return findDshDesktop({
    LOCALAPPDATA: localDir(app) && app,
    ProgramFiles: localDir(env.ProgramFiles) && env.ProgramFiles,
    'ProgramFiles(x86)': localDir(env['ProgramFiles(x86)']) && env['ProgramFiles(x86)'],
  })
}

// Dropping config is deliberate: clearing mcp_servers with -c still merges
// in user servers. Do not silently route a custom provider to the default API.
function codexGuard(cwd, env) {
  const user = (win ? env.USERPROFILE : env.HOME) || homedir()
  const home = env.CODEX_HOME || join(user, '.codex')
  const invalid = '无法核对 Codex 配置，已停止发送。请检查用户和项目的 config.toml。'
  if (!isAbsolute(home)) return invalid
  // The desk resolves the workspace to its physical path. USERPROFILE may
  // still use an 8.3 alias or junction. Stop at either spelling of the user
  // directory so unrelated ancestor configurations cannot block a turn.
  let boundary = user
  if (win) {
    try {
      boundary = realpathSync.native(user)
    } catch {
      // Keep checking every ancestor if the profile can't be resolved.
    }
  }
  const paths = new Set([join(home, 'config.toml')])
  for (let dir = cwd; ; dir = dirname(dir)) {
    if (!relative(user, dir) || (boundary !== user && !relative(boundary, dir))) break
    paths.add(join(dir, '.codex', 'config.toml'))
    if (dirname(dir) === dir || existsSync(join(dir, '.git'))) break
  }
  for (const path of paths) {
    try {
      const st = statSync(path, { throwIfNoEntry: false })
      if (!st) continue
      if (!st.isFile() || st.size > 2 * 1024 * 1024) return invalid
      const c = parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''))
      if (
        (c.model_provider !== undefined && c.model_provider !== 'openai') ||
        c.openai_base_url !== undefined ||
        c.chatgpt_base_url !== undefined ||
        c.model_providers?.openai ||
        c.profile !== undefined
      )
        return '检测到 Codex 自定义服务或配置档。协作台暂不支持该配置，任务未发送，请在原客户端中使用。'
    } catch {
      return invalid
    }
  }
}

function failure(detail, agent) {
  if (
    /not logged in|login required|missing[_ ]credentials?|unauthorized|invalid (?:api key|token)|authentication|not authenticated|please (?:log|sign) in|\b401\b/i.test(
      detail,
    )
  ) {
    if (agent === 'antigravity') return 'Antigravity 无法沿用当前登录，已停止本次任务。'
    if (agent === 'dsh') return 'DeepSeek Harness 登录不可用，请先完成账号登录或配置模型密钥，再重新发送。'
    return '登录状态不可用，请在对应客户端登录后重试。'
  }
  if (/rate.limit|usage.limit|quota|429\b/i.test(detail)) return '客户端额度不足或请求过于频繁，请稍后重试。'
  if (
    /\b(?:unknown model|model[_ ]not[_ ]found|unsupported[_ ]model|model.{0,100}is not supported when using Codex)\b/i.test(
      detail,
    )
  )
    return agent === 'codex'
      ? 'Codex CLI 选用的模型不可用，请检查 CLI 版本和账号支持的模型后重试。'
      : '当前模型不可用，请在对应客户端核对账号支持的模型后重试。'
  if (
    /unexpected argument|unknown (?:option|argument)|unrecognized (?:option|argument)|unknown feature/i.test(
      detail,
    )
  )
    return '当前命令行版本不支持所需的只读选项，请升级客户端后重试。'
  return '客户端未能完成任务，请在对应客户端检查登录、网络和模型设置。'
}

function killTree(child) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return
  const force = () => {
    try {
      child.kill('SIGKILL')
    } catch {}
  }
  if (win) {
    const exe = join(process.env.SystemRoot || 'C:\\Windows', 'System32/taskkill.exe')
    const kill = spawn(exe, ['/PID', String(child.pid), '/T', '/F'], {
      shell: false,
      windowsHide: true,
      stdio: 'ignore',
      timeout: 2500,
    })
    kill.on('error', force)
    kill.on('close', (code) => {
      if (code !== 0) force()
    })
  } else {
    try {
      process.kill(-child.pid, 'SIGKILL')
    } catch {
      force()
    }
  }
}

// command and env are internal dependencies for isolated tests, never API input.
export function runCli({ agent, cwd, prompt, onProgress, env = process.env, command = findCli(agent, env) }) {
  const controller = new AbortController()
  let stop = () => controller.abort()
  let launch
  const { promise, resolve, reject } = Promise.withResolvers()
  async function start() {
    const fail = (message) => reject(new Error(message))
    if (
      !supportsDirectReply(agent) ||
      typeof cwd !== 'string' ||
      !isAbsolute(cwd) ||
      typeof prompt !== 'string' ||
      !prompt.trim()
    )
      return fail('请选择客户端、项目目录并输入任务。')
    if (
      !command ||
      typeof command.command !== 'string' ||
      !isAbsolute(command.command) ||
      !Array.isArray(command.args) ||
      /\.(?:cmd|bat|ps1)$/i.test(command.command) ||
      (win && !/\.exe$/i.test(command.command))
    )
      return fail('没有找到可直接启动的命令行客户端，请安装后重新检测。')
    if (agent === 'codex') {
      const warning = codexGuard(cwd, env)
      if (warning) return fail(warning)
    }
    const adapter = adapters[agent]
    const startup = '无法启动客户端，请检查安装位置和项目目录。'
    let child, input
    try {
      if (agent === 'dsh') launch = prepareDshDirect(command, env, cwd)
      if (adapter?.workspace) {
        onProgress?.(adapter.preparing ?? '正在核对本机登录状态')
        launch = await adapter.workspace(command, env, controller.signal)
        if (controller.signal.aborted) return fail('任务已停止。')
      }
      if (launch?.error) return fail(launch.error)
      input = adapter?.encode ? adapter.encode(prompt) : prompt
      child = spawn(command.command, launch?.args ?? [...command.args, ...(adapter?.args || argv[agent])], {
        cwd: launch?.cwd ?? cwd,
        shell: false,
        windowsHide: true,
        detached: !win,
        stdio: 'pipe',
        env: adapter
          ? { ...env, ...adapter.env, ...launch?.env, COAGENT_DESK_DIRECT: '1' }
          : agent === 'claude'
            ? {
                ...env,
                CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
                CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
                DISABLE_AUTOUPDATER: '1',
              }
            : env,
      })
    } catch {
      return fail(controller.signal.aborted ? '任务已停止。' : startup)
    }
    const decoder = new StringDecoder('utf8')
    let line = '',
      bytes = 0,
      detail = '',
      answer = '',
      failed = false,
      complete = false,
      finished = false,
      progress = ''
    const timer = setTimeout(() => cancel('任务已超过 5 分钟，已停止运行。'), timeout)
    function cancel(message) {
      if (finished) return
      finished = true
      clearTimeout(timer)
      // Wait for the OS to close the child before allowing a new turn to
      // reuse the same workspace. A misbehaving descendant can hold a pipe.
      const fallback = setTimeout(() => fail(message), 4000)
      child.once('close', () => {
        clearTimeout(fallback)
        fail(message)
      })
      killTree(child)
    }
    stop = () => cancel('任务已停止。')
    function report(message) {
      if (progress === message || finished) return
      progress = message
      try {
        onProgress?.(message)
      } catch {}
    }
    function event(row) {
      let e
      try {
        e = JSON.parse(row)
      } catch {
        return
      }
      if (!e || typeof e !== 'object') return
      if (agent === 'codex') {
        if (e.type === 'turn.started') report('正在分析')
        if (e.type === 'item.started' && e.item?.type === 'command_execution') report('正在查阅项目')
        if (
          e.type === 'item.completed' &&
          e.item?.type === 'agent_message' &&
          typeof e.item.text === 'string'
        ) {
          answer = e.item.text
          report('正在整理回答')
        }
        if (e.type === 'turn.completed') complete = true
        if (e.type === 'turn.failed') failed = true
        if ((e.type === 'turn.failed' || e.type === 'error') && detail.length < 8192)
          detail += row.slice(0, 2048)
      } else {
        if (e.type === 'system' && e.subtype === 'init') report('正在分析')
        if (e.type === 'assistant') report('正在查阅项目')
        if (e.type === 'result') {
          complete = true
          failed = e.is_error === true || e.subtype !== 'success'
          if (failed && detail.length < 8192) detail += row.slice(0, 2048)
          else if (typeof e.result === 'string') answer = e.result
        }
      }
    }
    function consume(chunk, stderr) {
      if (finished) return
      if ((bytes += chunk.length) > limit) return cancel('客户端输出超过 8 MiB，已停止任务。请缩小分析范围。')
      if (stderr) {
        if (detail.length < 8192) detail += chunk.toString('utf8').slice(0, 8192)
        if (adapter?.authRequired?.test(detail)) cancel(failure(detail, agent))
        return
      }
      if (adapter) {
        if (!line) report('正在接收回答')
        line += decoder.write(chunk)
        return
      }
      const lines = (line + decoder.write(chunk)).split('\n')
      line = lines.pop()
      for (const row of lines) event(row)
    }
    child.once('spawn', () => report('正在启动客户端'))
    child.on('error', () => cancel(startup))
    child.stdout.on('data', (chunk) => consume(chunk, false))
    child.stderr.on('data', (chunk) => consume(chunk, true))
    for (const pipe of [child.stdin, child.stdout, child.stderr])
      pipe.on('error', () => cancel('与客户端的连接中断，请重试。'))
    child.once('close', (code) => {
      if (finished) return
      clearTimeout(timer)
      if (adapter) {
        finished = true
        // A missing DSH credential is a local preflight failure. Never retry
        // a turn that reached a provider or already emitted an answer.
        if (agent === 'dsh' && code === 1 && !line.trim() && shouldRetryDshAccount(command, detail, env)) {
          const retry = runCli({
            agent,
            cwd,
            prompt,
            onProgress,
            command: { ...command, dshAccount: true },
            env,
          })
          stop = retry.stop
          return resolve(retry.done)
        }
        if (code === 0) {
          try {
            const text = adapter.parse(line + decoder.end())
            if (typeof text === 'string' && text.trim()) return resolve(text)
          } catch {}
        }
        return fail(failure(detail, agent))
      }
      if (line) event(line + decoder.end())
      finished = true
      if (code !== 0 || failed || !complete || !answer.trim()) return fail(failure(detail, agent))
      resolve(answer)
    })
    child.stdin.end(input, 'utf8')
  }
  start().catch(reject)
  return { done: promise.finally(() => launch?.cleanup?.()), stop: () => stop() }
}
