import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'

// Both runtimes load standalone JS modules. Keep the templates independent of
// the deployment bundle and pass all conversation text on stdin, never argv.
const header = "// CoAgent local plugin v1\nimport { execFile } from 'node:child_process'\nconst argv = "
const common = String.raw`

function send(input) {
  if (!input.cwd || !input.session) return
  return new Promise((resolve) => {
    const child = execFile(argv[0], argv.slice(1), {
      shell: false, windowsHide: true, timeout: 4000, maxBuffer: 128 * 1024,
    }, (error, stdout) => resolve(error ? '' : stdout.trim()))
    child.stdin?.on('error', () => {})
    child.stdin?.end(JSON.stringify(input))
  }).catch(() => '')
}

function visible(message) {
  if (!Array.isArray(message?.content)) return ''
  const meta = message.metadata
  if (meta?.displayOnly || meta?.hidden || meta?.synthetic ||
      (meta?.displayRole && meta.displayRole !== message.role)) return ''
  if (message.content.some(p => p?.type === 'tool_use' || p?.type === 'tool-call' || p?.type === 'tool-result')) return ''
  return message.content.filter(p => p?.type === 'text' && typeof p.text === 'string')
    .map(p => p.text).join('\n').trim().slice(0, 65536)
}
`

const amp = String.raw`
export default function (amp) {
  const uri = amp.system.workspaceRoot
  if (!uri) return
  const cwd = amp.helpers.filePathFromURI(uri)
  amp.on('agent.start', async (event) => {
    if (event.changesWorkflow || typeof event.message !== 'string') return {}
    const content = await send({
      event: 'prompt', cwd, session: event.thread?.id, prompt: event.message.slice(0, 65536)
    })
    return content ? { message: { content, display: false } } : {}
  })
  amp.on('agent.end', async (event) => {
    if (event.status !== 'done' || !Array.isArray(event.messages)) return
    const last = event.messages.findLast(m => m.role === 'assistant')
    if (last?.stopReason && last.stopReason !== 'end_turn') return
    const reply = visible(last)
    if (reply) await send({ event: 'reply', cwd, session: event.thread?.id, reply })
  })
}
`

// Cline creates one plugin worker per session. beforeRun fires before its
// input is appended. Never mistake the previous turn for the new question.
const cline = String.raw`
let cwd, sessionId, run
export default {
  name: 'coagent',
  manifest: { capabilities: ['hooks'] },
  setup(_api, ctx) {
    cwd = ctx.cwd || ctx.workspaceInfo?.rootPath
    sessionId = ctx.session?.sessionId
  },
  hooks: {
    async beforeRun({ snapshot }) {
      if (snapshot.parentAgentId || !cwd) return
      const session = sessionId || snapshot.conversationId
      if (!session) return
      run = { id: snapshot.runId, session, index: snapshot.messages.length }
      const appendContext = await send({ event: 'prompt', cwd, session })
      if (appendContext) return { appendContext }
    },
    async afterRun({ snapshot, result }) {
      if (!run || snapshot.parentAgentId || run.id !== snapshot.runId) return
      const { index, session } = run
      run = undefined
      const messages = snapshot.messages.slice(index)
      const first = messages[0]
      const prompt = first?.role === 'user' && first.metadata?.userRunSpan !== 0 ? visible(first) : ''
      const last = messages.at(-1)
      const reply = result.status === 'completed' && last?.role === 'assistant' ? visible(last) : ''
      if (prompt || reply) await send({ event: 'reply', cwd, session, prompt, reply })
    }
  }
}
`

function plugin(path, argv, body) {
  const render = (args) => {
    if (!Array.isArray(args) || !args.every((s) => typeof s === 'string') || !args[0] || !isAbsolute(args[0]))
      throw Error('CoAgent 需要启动程序的绝对路径')
    return header + JSON.stringify(args) + common + body
  }
  return {
    path,
    edit(before, remove) {
      if (before !== null) {
        // Allow moving the portable app while protecting edits to the plugin.
        try {
          const args = JSON.parse(before.slice(header.length).split('\n', 1)[0])
          if (before !== render(args)) throw Error()
        } catch {
          throw Error('同名插件已存在或被修改，已保留原文件')
        }
      }
      return remove ? null : render(argv)
    },
  }
}

function location(home, key, fallback) {
  const dir = (home === homedir() && process.env[key]) || join(home, fallback)
  if (!isAbsolute(dir)) throw Error(key + ' 必须是绝对路径')
  return dir
}

const shared = {
  live: true,
  decode(input) {
    const { cwd, session, event, prompt, reply } = input || {}
    if (typeof cwd !== 'string' || !isAbsolute(cwd) || typeof session !== 'string' || !session.trim()) return
    if (event !== 'prompt' && event !== 'reply') return
    const result = { cwd, session, event }
    if (typeof prompt === 'string' && prompt.trim()) result.prompt = prompt
    if (event === 'reply' && typeof reply === 'string' && reply.trim()) result.reply = reply
    return result
  },
  encode(context) {
    return context || undefined
  },
}

export const bridges = {
  amp: {
    ...shared,
    notice: '适用于本机 Amp CLI。重启或运行 thread: reload configuration，在项目中提问后自动交接。',
    files(home, argv) {
      const base = location(home, 'XDG_CONFIG_HOME', '.config')
      return [plugin(join(base, 'amp', 'plugins', 'coagent.js'), argv, amp)]
    },
  },
  cline: {
    ...shared,
    notice: '适用于支持插件的 Cline CLI。重启后新建会话，提问时自动交接，回合结束后同步可见文本。',
    files(home, argv) {
      const base = location(home, 'CLINE_DIR', '.cline')
      return [plugin(join(base, 'plugins', 'coagent.js'), argv, cline)]
    },
  },
}
