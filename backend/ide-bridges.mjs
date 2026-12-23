import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { hookFiles } from './connectors.mjs'
import { jsonHooks, shellCommand } from './bridge-utils.mjs'

const windows = process.platform === 'win32'
const projectVars = {
  trae: 'TRAE_PROJECT_DIR',
  codebuddy: 'CODEBUDDY_PROJECT_DIR',
  devin: 'DEVIN_PROJECT_DIR',
  openhands: 'OPENHANDS_PROJECT_DIR',
}
const text = (value) => typeof value === 'string' && value.trim().length > 0
const local = (path) =>
  text(path) &&
  !path.includes('\0') &&
  isAbsolute(path) &&
  (windows ? /^[a-z]:[\\/]/i.test(path) : !path.startsWith('//'))
const canonical = (path) => (windows ? resolve(path).toLowerCase() : resolve(path))

// TRAE uses PowerShell and OpenHands uses Python's shell=True (cmd on Windows).
// The other launchers can use different shells. A simple, unquoted absolute
// program name and separately quoted arguments work in cmd, PowerShell and Bash.
function command(id, argv) {
  if (!windows || id === 'trae') return shellCommand(argv)
  if (id === 'openhands') return shellCommand(argv, 'cmd')
  const args = argv.map((s) => s.replaceAll('\\', '/'))
  if (args.some((s) => /["%!$\x60]/.test(s))) throw Error('此客户端不支持当前路径中的 shell 特殊字符。')
  const simple = /^[a-z]:\/[a-z0-9_.\/-]+$/i
  if (simple.test(args[0])) return args[0] + ' ' + shellCommand(args.slice(1), 'cmd')
  // PowerShell needs the call operator when the executable is quoted. Use
  // Windows' own executable, never search the project directory for a shell.
  const ps = join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe').replaceAll(
    '\\',
    '/',
  )
  if (!simple.test(ps)) throw Error('无法确定 Windows PowerShell 的启动路径。')
  return ps + ' -NoProfile -NonInteractive -Command "' + shellCommand(args, 'powershell') + '"'
}

function handler(id, argv) {
  return { type: 'command', command: command(id, argv), timeout: windows ? 12 : 5 }
}

function standard(path, id, argv) {
  const hook = handler(id, argv)
  const events = { SessionStart: hook, UserPromptSubmit: hook }
  // Only TRAE documents a final response field on the normal Stop event.
  if (id === 'trae') events.Stop = hook
  return [
    {
      path,
      edit: (before, remove) => jsonHooks(before, remove, { events, version: id === 'trae' ? 1 : undefined }),
    },
  ]
}

// Kiro's standalone schema is an array, not a Claude-style keyed object.
// The dedicated file is replaced only if it is still the exact file we wrote.
// Bind its fingerprint to the local owner, allowing a portable app to move.
function kiroFiles(home, argv, roots = []) {
  const render = (cmd) => {
    const owner = createHash('sha256')
      .update(JSON.stringify([argv.slice(-3), cmd]))
      .digest('hex')
      .slice(0, 16)
    const hooks = ['SessionStart', 'UserPromptSubmit'].map((trigger) => ({
      name: 'CoAgent · ' + trigger,
      description: 'CoAgent v1 · ' + owner,
      trigger,
      action: { type: 'command', command: cmd },
      timeout: windows ? 12 : 5,
    }))
    return JSON.stringify({ version: 'v1', hooks }, null, 2) + '\n'
  }
  const next = render(command('kiro', argv))
  return (roots.length ? roots : [home]).map((dir) => ({
    path: join(dir, '.kiro/hooks/coagent.json'),
    edit(before, remove) {
      if (before !== null && before !== next) {
        const last = hookFiles.parse(before)?.hooks?.[0]?.action?.command
        if (!text(last) || before !== render(last))
          throw Error('Kiro 的 coagent.json 已有其他内容或被修改，已保留原文件。')
      }
      return remove ? null : next
    },
  }))
}

// OpenHands accepts either snake_case or PascalCase and optionally a "hooks"
// wrapper. Its SDK rejects both spellings of the same event in a single file.
function canvasFiles(home, argv, roots = []) {
  const hook = handler('openhands', argv)
  return roots.map((dir) => ({
    path: join(dir, '.openhands/hooks.json'),
    edit(before, remove) {
      const config = before === null ? {} : hookFiles.parse(before.replace(/^\uFEFF/, ''))
      const wrapped = Object.hasOwn(config, 'hooks')
      const target = wrapped ? config.hooks : config
      if (!target || typeof target !== 'object' || Array.isArray(target))
        throw Error('OpenHands 的 hooks 必须是对象。')
      const events = {}
      for (const [event, key] of [
        ['SessionStart', 'session_start'],
        ['UserPromptSubmit', 'user_prompt_submit'],
      ]) {
        if (Object.hasOwn(target, event) && Object.hasOwn(target, key))
          throw Error('OpenHands 存在重复的事件名称，已保留原文件。')
        events[Object.hasOwn(target, event) ? event : key] = hook
      }
      return jsonHooks(before, remove, { events, path: wrapped ? ['hooks'] : [] })
    },
  }))
}

function decode(id) {
  return (input, env = {}) => {
    if (
      !input ||
      typeof input !== 'object' ||
      input.agent_type ||
      input.agent_id ||
      input.parent_session_id ||
      input.subagent_id ||
      input.cursor_version ||
      (input.session_type && input.session_type !== 'main')
    )
      return
    for (const [host, key] of Object.entries(projectVars)) {
      if (id !== host && env[key]) return
    }
    const canvas = id === 'openhands'
    if (canvas ? input.hook_event_name : input.event_type || env.OPENHANDS_EVENT_TYPE) return
    const hostDir = projectVars[id] ? env[projectVars[id]] : undefined
    const cwd = (canvas ? input.working_dir : input.cwd) ?? hostDir
    const session = input.session_id
    if (!local(cwd) || !text(session) || session.length > 200) return
    // TRAE supplies workspace_roots even for a single project. A global hook
    // in a multi-root window only reports the first root as cwd, so skip it.
    const roots = input.workspace_roots
    if (
      roots !== undefined &&
      (id !== 'trae' ||
        !Array.isArray(roots) ||
        roots.length !== 1 ||
        !local(roots[0]) ||
        canonical(roots[0]) !== canonical(cwd))
    )
      return
    if (hostDir && (!local(hostDir) || canonical(cwd) !== canonical(hostDir))) return
    const event = canvas ? input.event_type : input.hook_event_name
    if (
      canvas &&
      ((env.OPENHANDS_EVENT_TYPE && env.OPENHANDS_EVENT_TYPE !== event) ||
        (env.OPENHANDS_SESSION_ID && env.OPENHANDS_SESSION_ID !== session))
    )
      return
    if (event === 'SessionStart' || (id === 'kiro' && ['agentSpawn', 'AgentSpawn'].includes(event)))
      return { cwd, session, event: 'start' }
    if (event === 'UserPromptSubmit') {
      const prompt = canvas ? input.message : (input.prompt ?? (id === 'kiro' ? env.USER_PROMPT : undefined))
      if (text(prompt)) return { cwd, session, event: 'prompt', prompt }
    }
    if (event === 'Stop' && id === 'trae' && text(input.last_assistant_message)) {
      return { cwd, session, event: 'reply', reply: input.last_assistant_message }
    }
  }
}

function encode(context, input) {
  if (context && ['SessionStart', 'UserPromptSubmit'].includes(input.hook_event_name)) {
    return { hookSpecificOutput: { hookEventName: input.hook_event_name, additionalContext: context } }
  }
}

function devinPath(home) {
  if (!windows) return join(home, '.config/devin/config.json')
  const roaming = (home === homedir() && process.env.APPDATA) || join(home, 'AppData/Roaming')
  if (!local(roaming)) throw Error('Devin 用户配置目录必须是本机绝对路径。')
  return join(roaming, 'devin/config.json')
}

export const bridges = {
  // https://docs.trae.cn/ide_hook-configuration-reference
  trae: {
    notice:
      '适用于 TRAE 中国版单根工作区。在 Hook 设置中启用全局 Hook 并新建会话。支持提问和最终回复。请勿重复导入 Claude Code 的 CoAgent 钩子。',
    live: true,
    files: (home, argv) => standard(join(home, '.trae-cn/hooks.json'), 'trae', argv),
    decode: decode('trae'),
    encode,
  },
  // https://www.codebuddy.ai/docs/ide/Features/hooks
  codebuddy: {
    notice:
      '在 CodeBuddy IDE 中检查 Hook 并新建会话。项目配置可覆盖用户配置。可加载记忆并同步提问，不采集回复。',
    live: true,
    files: (home, argv) => standard(join(home, '.codebuddy/settings.json'), 'codebuddy', argv),
    decode: decode('codebuddy'),
    encode,
  },
  // https://kiro.dev/docs/hooks/ and https://kiro.dev/docs/hooks/actions/
  kiro: {
    notice:
      'Kiro IDE 请用「指定目录」选择工作区根目录。其他范围仅在 CLI V3 生效。请新建会话，可加载记忆并同步提问。项目钩子含本机路径，请勿提交。',
    live: true,
    usesRoots: true,
    files: kiroFiles,
    decode: decode('kiro'),
    encode: (context) => context || undefined,
  },
  // https://docs.devin.ai/cli/extensibility/hooks/lifecycle-hooks
  devin: {
    notice:
      '适用于 Devin Local 本地会话。重启后检查 /hooks，支持加载记忆和同步提问。请避免同时导入 Claude 的 CoAgent 钩子。',
    live: true,
    files: (home, argv) => standard(devinPath(home), 'devin', argv),
    decode: decode('devin'),
    encode,
  },
  // https://docs.openhands.dev/openhands/usage/customization/hooks
  openhands: {
    notice:
      '仅限 Agent Canvas 本机后端。请用「指定目录」选择实际 Working folder，再新建会话。支持加载记忆并同步提问。项目钩子含本机路径，请勿提交。',
    projectOnly: true,
    live: true,
    files: canvasFiles,
    decode: decode('openhands'),
    encode: (context) => (context ? { additionalContext: context } : undefined),
  },
}
