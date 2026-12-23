import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { parse as parseToml } from 'smol-toml'
import { shellCommand, jsonHooks } from './bridge-utils.mjs'

const windows = process.platform === 'win32'
const paths = {
  qwen: ['.qwen', 'QWEN_HOME'],
  qoder: ['.qoder'],
  gemini: ['.gemini'],
  copilot: ['.copilot', 'COPILOT_HOME'],
  kimi: ['.kimi-code', 'KIMI_CODE_HOME'],
  vibe: ['.vibe', 'VIBE_HOME'],
}
function root(home, id) {
  if (!isAbsolute(home)) throw Error('用户目录必须为绝对路径')
  const [folder, key] = paths[id]
  // A supplied test/alternate home must never inherit the user's real paths.
  const override = key && home === homedir() && process.env[key]
  if (!override) return join(home, folder)
  if (!isAbsolute(override)) throw Error(key + ' 必须为绝对路径')
  return override
}

const common = { SessionStart: 'start', UserPromptSubmit: 'prompt', Stop: 'reply' }
const events = {
  qwen: common,
  qoder: common,
  kimi: common,
  gemini: { SessionStart: 'start', BeforeAgent: 'prompt', AfterAgent: 'reply' },
  vibe: { session_start: 'start', pre_agent: 'prompt', post_agent: 'reply' },
  copilot: { sessionStart: 'start', userPromptSubmitted: 'prompt' },
}
const answers = {
  gemini: 'prompt_response',
  qwen: 'last_assistant_message',
  qoder: 'last_assistant_message',
  kimi: 'response_text',
  vibe: 'response_text',
}

function decode(id, input, extra) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return
  // Copilot's camelCase payloads do not include an event key. Each command
  // supplies its own event as a fixed suffix to the local launcher arguments.
  const key = id === 'copilot' ? extra : input.hook_event_name
  if (typeof key !== 'string' || !Object.hasOwn(events[id], key)) return
  const event = events[id][key]
  const session = id === 'copilot' ? input.sessionId : input.session_id
  const { cwd } = input
  if (
    typeof session !== 'string' ||
    !session.trim() ||
    session.length > 200 ||
    typeof cwd !== 'string' ||
    !isAbsolute(cwd) ||
    cwd.includes('\0')
  )
    return
  if (
    input.parent_session_id ||
    input.parent_agent_id ||
    input.agentId ||
    input.agentType ||
    input.parentAgentId ||
    input.subagent_id
  )
    return
  if (input.agent_id && !(id === 'kimi' && input.agent_id === 'main')) return
  // Qwen explicitly allows agent_type on the root SessionStart.
  if (input.agent_type && !(id === 'qwen' && event === 'start')) return
  if (input.workspace_dirs && (!Array.isArray(input.workspace_dirs) || input.workspace_dirs.length > 1))
    return
  if (id === 'vibe' && event !== 'start' && input.agent_name !== 'main') return
  if (id === 'kimi' && input.client_type && input.client_type !== 'kimi_code_cli') return
  const packet = { cwd, session, event }
  if (event === 'start') return packet
  const field = event === 'reply' ? answers[id] : 'prompt'
  // Do not read transcript_path, tool results, model reasoning or attachments.
  if (!field || typeof input[field] !== 'string' || !input[field].trim()) return
  return { ...packet, [event]: input[field] }
}
function encode(id, context, input) {
  if (!context || typeof context !== 'string' || !input) return
  if (id === 'copilot') return input.prompt === undefined ? { additionalContext: context } : undefined
  const key = input.hook_event_name
  if (!['start', 'prompt'].includes(events[id][key])) return
  if (id === 'vibe') return { hook_specific_output: { additional_context: context } }
  const out = { additionalContext: context }
  if (id !== 'kimi') out.hookEventName = key
  return { hookSpecificOutput: out }
}

// https://geminicli.com/docs/hooks/reference/
// https://qwenlm.github.io/qwen-code-docs/en/users/features/hooks/
// https://docs.qoder.com/cli/hooks
function jsonPlan(id, home, argv) {
  const path = join(root(home, id), 'settings.json')
  if (argv.some((value) => /[\0\r\n$]/.test(value)))
    throw Error('路径中含客户端会自动展开的变量或换行，请更换目录')
  const handler =
    id === 'gemini'
      ? { type: 'command', command: shellCommand(argv), timeout: 12000 }
      : { type: 'command', command: argv[0], args: argv.slice(1), timeout: 12 }
  const hooks = Object.fromEntries(Object.keys(events[id]).map((key) => [key, handler]))
  return [{ path, edit: (before, remove) => jsonHooks(before, remove, { events: hooks }) }]
}

const digest = (s) => createHash('sha256').update(s).digest('hex')
const conflict = () => {
  throw Error('已有同名配置或 CoAgent 钩子已被编辑，已保留原文件。请先检查对应配置。')
}

// https://docs.github.com/en/copilot/reference/hooks-reference
// The Copilot harness uses flat arrays, not Claude-style matcher groups. Own
// exactly one file and never overwrite a user's additions, even on removal.
function copilotPlan(home, argv) {
  const path = join(root(home, 'copilot'), 'hooks', 'coagent.json')
  const hooks = Object.fromEntries(
    Object.keys(events.copilot).map((key) => [
      key,
      [
        {
          type: 'command',
          [windows ? 'powershell' : 'bash']: shellCommand([...argv, key]),
          timeoutSec: 12,
        },
      ],
    ]),
  )
  // A versioned env field describes ownership without adding unsupported keys.
  const tag = 'COAGENT_COPILOT_V1'
  const render = (entries) => {
    const tagged = {
      ...entries,
      sessionStart: [{ ...entries.sessionStart[0], env: { [tag]: digest(JSON.stringify(entries)) } }],
    }
    return JSON.stringify({ version: 1, hooks: tagged }, null, 2) + '\n'
  }
  const target = render(hooks)
  return [
    {
      path,
      edit(before, remove) {
        if (before !== null && before !== target) {
          try {
            const previous = JSON.parse(before).hooks
            delete previous.sessionStart[0].env
            if (render(previous) !== before) conflict()
          } catch {
            conflict()
          }
        }
        return remove ? null : target
      },
    },
  ]
}

// Vibe uses Git Bash on Windows when present and PowerShell otherwise.
// Use the same explicit interpreter under both, with no shell expansion in
// the outer quoted command. Kimi's command can likewise run under cmd.exe.
function tomlCommand(argv) {
  if (!windows) return shellCommand(argv)
  const ps =
    (process.env.SystemRoot || 'C:\\Windows').replaceAll('\\', '/') +
    '/System32/WindowsPowerShell/v1.0/powershell.exe'
  if (!/^[a-z]:\/[\w./-]+$/i.test(ps) || argv.some((s) => /["$%!\x60]/.test(s)))
    throw Error('Windows 启动路径含不支持的特殊字符，请更换安装目录')
  return (
    ps +
    ' -NoProfile -NonInteractive -Command "' +
    shellCommand(
      argv.map((s) => s.replaceAll('\\', '/')),
      'powershell',
    ) +
    '"'
  )
}

// https://www.kimi.com/code/docs/en/kimi-code-cli/customization/hooks.html
// https://docs.mistral.ai/vibe/code/cli/hooks
function tomlPlan(id, home, argv) {
  const vibe = id === 'vibe'
  const path = join(root(home, id), vibe ? 'hooks.toml' : 'config.toml')
  const command = tomlCommand(argv)
  const rules = Object.entries(events[id]).map(([key, event]) =>
    vibe
      ? {
          name: 'coagent-' + key,
          type: key,
          ...(event === 'start' ? {} : { match: 'main' }),
          command,
          timeout: 12,
        }
      : { event: key, command, timeout: 12 },
  )
  const block = rules
    .map(
      (rule) =>
        '[[hooks]]\n' +
        Object.entries(rule)
          .map(([key, value]) => key + ' = ' + JSON.stringify(value))
          .join('\n'),
    )
    .join('\n\n')
  const start = '# >>> CoAgent ' + id + ' v1 '
  const end = '# <<< CoAgent ' + id + ' v1'
  return [
    {
      path,
      edit(before, remove) {
        if (remove && before === null) return null
        const bom = before?.startsWith('\uFEFF') ? '\uFEFF' : ''
        const original = before === null ? '' : before.slice(bom.length)
        const config = toml(original)
        let base = original,
          created = before === null
        if (original.includes(start) || original.includes(end)) {
          const left = original.split(start)
          const right = left[1]?.split(end)
          if (
            left.length !== 2 ||
            right?.length !== 2 ||
            !left[0].endsWith('\n') ||
            !right[1].startsWith('\n')
          )
            conflict()
          const split = right[0].indexOf('\n')
          const meta = right[0].slice(0, split)
          const body = right[0].slice(split + 1)
          const inline = meta.startsWith('inline ')
          created = meta.startsWith('new ')
          if (meta !== (inline ? 'inline ' : created ? 'new ' : 'existing ') + digest(body)) conflict()
          base = left[0].slice(0, -1) + right[1].slice(1)
          // Catch e.g. keys added *after* our final table. Removing its header
          // would silently reparent those keys into an unrelated TOML table.
          checkHooks(toml(base), config, toml(inline ? 'hooks = [\n' + body + ']' : body).hooks, inline)
        }
        if (remove) return created && !base ? null : bom + base
        const existing = toml(base)
        if (existing.hooks !== undefined && !Array.isArray(existing.hooks)) conflict()
        if (
          existing.hooks?.some((row) =>
            rules.some((rule) => (rule.name && row?.name === rule.name) || row?.command === command),
          )
        )
          conflict()
        // Some clients persist hooks as a literal array, often just hooks = [].
        // TOML forbids opening a [[hooks]] table beside that declaration.
        const inline = existing.hooks && /^[ \t]*hooks[ \t]*=[ \t]*\[/m.exec(base)
        const body = inline
          ? rules
              .map(
                (rule) =>
                  '{ ' +
                  Object.entries(rule)
                    .map(([k, v]) => k + ' = ' + JSON.stringify(v))
                    .join(', ') +
                  ' },\n',
              )
              .join('')
          : block + '\n'
        const at = inline ? inline.index + inline[0].length : base.length
        const tag = inline ? 'inline ' : created ? 'new ' : 'existing '
        const next =
          base.slice(0, at) + '\n' + start + tag + digest(body) + '\n' + body + end + '\n' + base.slice(at)
        checkHooks(existing, toml(next), toml(block).hooks, inline)
        return bom + next
      },
    },
  ]
}
function toml(text) {
  try {
    return parseToml(text)
  } catch {
    throw Error('TOML 配置无法安全合并，请检查语法和已有的 hooks 数组。')
  }
}
function checkHooks(base, combined, rules, inline) {
  const previous = base.hooks ?? []
  if (!Array.isArray(rules) || !Array.isArray(previous)) conflict()
  const hooks = inline ? [...rules, ...previous] : [...previous, ...rules]
  if (!isDeepStrictEqual({ ...combined }, { ...base, hooks })) conflict()
}

const notices = {
  gemini: '适用于仍可使用 Gemini CLI 且已启用钩子的账号。重开会话，使用 /hooks 核对。',
  qwen: '请使用支持命令参数数组的新版 Qwen Code，在 /hooks 中检查，并新建会话。',
  qoder: '请使用支持命令参数数组的新版 Qoder CLI，确保已加载用户级配置后新建会话。',
  copilot:
    '仅限本机 Copilot 会话，Windows 需 PowerShell 7。新建会话加载记忆，仅同步用户提问。沙箱需允许访问 CoAgent。',
  kimi: '面向新版 Kimi Code CLI。请在本地项目新建会话，不适用于 kimi web 或远程工作区。',
  vibe: '请在新版 Vibe Code CLI 新建会话并用 /hooks 检查。仅同步主会话，Windows 需 PowerShell。',
}
export const bridges = Object.fromEntries(
  Object.entries(notices).map(([id, notice]) => [
    id,
    {
      notice,
      live: true,
      promptContext: id !== 'copilot',
      files(home, argv) {
        if (id === 'copilot') return copilotPlan(home, argv)
        if (id === 'vibe' || id === 'kimi') return tomlPlan(id, home, argv)
        return jsonPlan(id, home, argv)
      },
      decode: (input, env, extra) => decode(id, input, extra),
      encode: (context, input) => encode(id, context, input),
    },
  ]),
)
