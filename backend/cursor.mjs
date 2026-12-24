import { lstatSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { hookFiles } from './connectors.mjs'
import { scope } from './store.mjs'
import { nativeContext } from './resume.mjs'

// Cursor's local Agents Window protocol. User hooks run in ~/.cursor, so use
// only the absolute workspace root in the payload to determine project scope.
const events = ['sessionStart', 'beforeSubmitPrompt', 'afterAgentResponse']
const marker = " '--coagent-cursor-v1'"
const notice =
  '请在 Cursor 的钩子设置中检查配置并新建会话。启动时异步注入，首轮可能错过上下文。部分 CLI 不发送全部事件。'
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
function validHandler(item) {
  if (!object(item)) return false
  if (item.type === 'prompt') return typeof item.prompt === 'string' && !!item.prompt.trim()
  return (
    (item.type === undefined || item.type === 'command') &&
    typeof item.command === 'string' &&
    !!item.command.trim()
  )
}

function commandHook(command) {
  if (typeof command !== 'string' || !/^"[^"\r\n\0]+"(?: "[^"\r\n\0]+")+$/.test(command)) {
    throw new Error('Cursor 启动参数必须逐项加引号')
  }
  const argv = command.slice(1, -1).split('" "')
  if (argv.at(-4) !== 'hook' || argv.at(-3) !== 'cursor') throw new Error('Cursor 启动命令不匹配')
  const windows = process.platform === 'win32'
  const quote = (s) => "'" + s.replaceAll("'", windows ? "''" : "'\\''") + "'"
  // Unlike Claude and Codex, Cursor has no statusMessage or hook identifier.
  // An inert final argument lets us identify only our own command across upgrades.
  const value = (windows ? '& ' : '') + argv.map(quote).join(' ') + marker
  return { type: 'command', command: value, timeout: windows ? 12 : 5 }
}

function edit(original, command, removing) {
  const { parse, put, remove } = hookFiles
  const bom = original?.startsWith('\uFEFF') ? '\uFEFF' : ''
  let text = original === null ? '{}' : original.slice(bom.length)
  const config = parse(text)
  if (config.version !== undefined && config.version !== 1) throw new Error('不支持此 Cursor hooks 配置版本')
  if (config.hooks !== undefined && !object(config.hooks)) throw new Error('Cursor hooks 必须是对象')
  if (!removing && (config.enabled === false || config.disabled === true)) {
    throw new Error('Cursor 已停用本地钩子，已保留原配置')
  }
  const hook = removing ? null : commandHook(command)
  if (!removing && config.version === undefined) text = put(text, ['version'], 1)
  for (const event of events) {
    const path = ['hooks', event]
    const list = config.hooks?.[event]
    if (list !== undefined && (!Array.isArray(list) || !list.every(validHandler))) {
      throw new Error('Cursor ' + event + ' 配置无效，已保留原文件')
    }
    let found = false
    let count = list?.length || 0
    for (let i = count - 1; i >= 0; i--) {
      const item = list[i]
      if (
        item.type !== 'command' ||
        typeof item.command !== 'string' ||
        !item.command.endsWith(marker) ||
        !item.command.includes(" 'hook' 'cursor' ")
      )
        continue
      if (removing || found) {
        text = remove(text, [...path, i])
        count--
      } else {
        found = true
        if (item.command !== hook.command || item.timeout !== hook.timeout) {
          text = put(text, [...path, i], { ...item, ...hook })
        }
      }
    }
    if (!removing && !found) text = put(text, [...path, -1], hook)
    if (removing && list?.length && !count) text = remove(text, path)
  }
  const next = parse(text)
  if (original === null) return removing ? null : JSON.stringify(next, null, 2) + '\n'
  return bom + text
}

export function cursorConfig(action, home, command) {
  if (!isAbsolute(home)) throw new Error('请提供 Cursor 用户目录的绝对路径')
  if (!['inspect', 'install', 'remove', 'plan'].includes(action)) throw new Error('不支持的 Cursor 配置操作')
  const dir = join(home, '.cursor')
  const path = join(dir, 'hooks.json')
  try {
    if (lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw new Error('Cursor 配置目录为链接，已停止写入')
    }
    const before = hookFiles.read(path)
    const removing = action === 'remove'
    const after = edit(before, command, removing)
    if (action === 'plan') return [hookFiles.plannedFile(path, before, after)]
    if (action === 'inspect') return { path, installed: before === after, notice }
    hookFiles.replace(path, before, after)
    return { path, installed: !removing, notice: removing ? '请重新打开 Cursor。' : notice }
  } catch (error) {
    if (action !== 'inspect') throw error
    return { path, installed: false, invalid: true, notice: error.message }
  }
}

export function cursorHook(store, agent, input) {
  const event = input?.hook_event_name
  if (agent !== 'cursor' || !events.includes(event)) return
  // beforeSubmitPrompt requires an affirmative answer even when sharing is off.
  const pass = event === 'beforeSubmitPrompt' ? { continue: true } : {}
  const roots = input.workspace_roots
  const session = input.conversation_id || input.session_id
  if (
    !Array.isArray(roots) ||
    roots.length !== 1 ||
    typeof roots[0] !== 'string' ||
    !isAbsolute(roots[0]) ||
    typeof session !== 'string' ||
    !session.trim() ||
    session.length > 200 ||
    input.subagent_id ||
    input.parent_conversation_id ||
    input.agent_id ||
    input.agent_type ||
    input.is_background_agent ||
    process.env.CURSOR_CODE_REMOTE === 'true'
  )
    return pass
  const [cwd] = roots
  return store.tx(() => {
    const group = store.forAgent(agent)
    if (!group || !scope(group, cwd)) return pass
    const at = Date.now()
    store.run('INSERT OR REPLACE INTO contact(agent,at,evt) VALUES(?,?,?)', agent, at, event)
    if (event === 'sessionStart') {
      const context = nativeContext(store, group, agent, cwd, session)
      return context ? { additional_context: context } : pass
    }
    // Only the two visible text fields are eligible, never attachments, tool
    // payloads, transcript files, account details, or afterAgentThought.
    const user = event === 'beforeSubmitPrompt'
    store.record(group, {
      session,
      cwd,
      agent,
      at,
      role: user ? 'user' : 'assistant',
      text: user ? input.prompt : input.text,
    })
    return pass
  })
}
