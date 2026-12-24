import { createHash, randomUUID } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { hookFiles } from './connectors.mjs'

function paths(home) {
  if (!isAbsolute(home)) throw Error('请提供用户目录的绝对路径')
  const env = home === homedir() ? process.env : {}
  const config = env.OPENCODE_CONFIG_DIR || join(env.XDG_CONFIG_HOME || join(home, '.config'), 'opencode')
  const db = env.OPENCODE_DB || join(env.XDG_DATA_HOME || join(home, '.local/share'), 'opencode/opencode.db')
  if (!isAbsolute(config)) throw Error('OpenCode 配置目录必须是绝对路径')
  return { config, db, path: join(config, 'plugins/coagent.js') }
}

export function openCodeRoots(home = homedir()) {
  const { config, db } = paths(home)
  return isAbsolute(db) ? [config, db] : [config]
}

// A dependency-free server plugin, kept as source so the packaged executable
// never needs to find a template or a node_modules directory at runtime.
// https://opencode.ai/docs/build/plugins/migrate-v1/#support-v1-and-v2-from-one-package
const plugin = String.raw`
import { execFile } from 'node:child_process'
import { isAbsolute } from 'node:path'

function send(session_id, cwd, hook_event_name, fields) {
  if (!session_id || !cwd || !isAbsolute(cwd)) return
  return new Promise(resolve => {
    const child = execFile(program, args, {
      windowsHide: true, shell: false, timeout: 5000, maxBuffer: 128 * 1024, encoding: 'utf8'
    }, (error, stdout) => {
      if (error || !stdout) return resolve()
      try { resolve(JSON.parse(stdout).hookSpecificOutput?.additionalContext) }
      catch { resolve() }
    })
    child.stdin.on('error', () => {})
    child.stdin.end(JSON.stringify({ session_id, cwd, hook_event_name, ...fields }))
  })
}

const publicText = parts => (parts || []).filter(p =>
  p.type === 'text' && !p.synthetic && !p.ignored && typeof p.text === 'string'
).map(p => p.text).join('\n')

// Defer prompt capture until the request is admitted. Never modify the saved
// prompt, and never replay a cached memory after sharing has been paused.
function bridge(locate) {
  const pending = new Map()
  const active = new Map()
  function put(map, id, value) {
    if (map.size >= 256) map.delete(map.keys().next().value)
    map.set(id, value)
  }
  return {
    prompt(id, text) { if (id) put(pending, id, String(text || '').slice(0, 32000)) },
    async context(id, system, v2) {
      if (!id || !Array.isArray(system) || (active.has(id) && !pending.has(id))) return
      const prompt = pending.get(id)
      pending.delete(id)
      try {
        const cwd = await locate(id)
        if (!cwd) return
        put(active, id, cwd)
        const text = await send(id, cwd, prompt === undefined ? 'SessionStart' : 'UserPromptSubmit', {prompt})
        if (typeof text === 'string' && text) system.push(v2 ? {type: 'text', text} : text)
      } catch {}
    },
    async reply(id, text) {
      if (!active.has(id) || typeof text !== 'string' || !text.trim()) return
      try { await send(id, active.get(id), 'Stop', {last_assistant_message: text.slice(0, 32000)}) }
      catch {}
    }
  }
}

export default {
  id: 'coagent',
  async setup(ctx) {
    const link = bridge(async sessionID => {
      const info = await ctx.session.get({sessionID})
      if (!info.parentID) return info.location?.directory
    })
    await ctx.session.hook('prompt', e => link.prompt(e.sessionID, e.prompt?.text))
    await ctx.session.hook('context', e => link.context(e.sessionID, e.system, true))
    const controller = new AbortController()
    async function watch() {
      const types = ['session.text.ended']
      for await (const event of ctx.event.subscribe({types, signal: controller.signal})) {
        if (event.type !== types[0]) continue
        const data = event.data ?? event.properties ?? event
        await link.reply(data.sessionID, data.text)
      }
    }
    watch().catch(() => {})
    return () => controller.abort()
  },
  async server({client, directory}) {
    const link = bridge(async id => {
      const {data} = await client.session.get({path:{id}})
      if (data && !data.parentID) return data.directory || directory
    })
    return {
      'chat.message': async ({sessionID}, output) => link.prompt(sessionID, publicText(output.parts)),
      'experimental.chat.system.transform': async ({sessionID}, output) => {
        // V1 also calls this hook when generating the conversation title.
        if (output.system?.some(s => /you are a title generator/i.test(s))) return
        await link.context(sessionID, output.system, false)
      },
      'experimental.text.complete': async ({sessionID}, output) => link.reply(sessionID, output.text),
      event: async ({event}) => {
        if (event.type !== 'session.idle') return
        const id = event.properties?.sessionID
        if (!id) return
        try {
          const {data} = await client.session.messages({path:{id}, query:{limit:1}})
          const last = data?.at(-1)
          if (last?.info?.role === 'assistant' && !last.info.summary) await link.reply(id, publicText(last.parts))
        } catch {}
      }
    }
  }
}
`

const header = '// CoAgent OpenCode bridge v1\nconst [program, ...args] = '
const render = (argv) => header + JSON.stringify(argv) + plugin
function readPlugin(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (!stat) return null
  if (stat.isFile() && stat.nlink === 1 && stat.size < 128 * 1024) {
    const content = readFileSync(path, 'utf8')
    if (content.startsWith(header) && content.endsWith(plugin)) {
      const argv = parse(content.slice(header.length, -plugin.length))
      if (Array.isArray(argv) && content === render(argv)) return content
    }
  }
  throw Error('OpenCode 的 coagent.js 已有其他内容或是链接，已保留原文件。')
}

export function openCodeConfig(action, home, command) {
  const { path } = paths(home)
  const notice = '重新启动 OpenCode 服务并发送一条提问。支持 OpenCode 1.18.29+ 和 2.x 的本地服务插件。'
  try {
    if (!['inspect', 'install', 'remove', 'plan'].includes(action)) throw Error('无效的 OpenCode 配置操作')
    if (lstatSync(dirname(path), { throwIfNoEntry: false })?.isSymbolicLink())
      throw Error('插件目录为链接，已停止写入。')
    const before = readPlugin(path)
    const remove = action === 'remove'
    let after = null
    if (!remove) {
      if (typeof command !== 'string' || !/^"[^"\0\r\n]+"(?: "[^"\0\r\n]+")*$/.test(command))
        throw Error('无效的 OpenCode 启动命令')
      const args = command.slice(1, -1).split('" "')
      const hook = args.indexOf('hook')
      if (!isAbsolute(args[0]) || hook < 2 || args[hook + 1] !== 'opencode')
        throw Error('无效的 OpenCode 回调参数')
      after = render(args)
    }
    if (action === 'plan') return [hookFiles.plannedFile(path, before, after)]
    if (action === 'inspect') return { path, installed: before === after, notice }
    if (before !== after) {
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
      const temp = path + '.coagent-' + randomUUID()
      const mode = { flag: 'wx', flush: true, mode: 0o600 }
      try {
        if (!remove) writeFileSync(temp + '.tmp', after, mode)
        if (before !== null) writeFileSync(temp + '.bak', before, mode)
        if (readPlugin(path) !== before) throw Error('OpenCode 插件已被其他程序修改，请重试。')
        if (remove) unlinkSync(path)
        else renameSync(temp + '.tmp', path)
      } finally {
        if (existsSync(temp + '.tmp')) unlinkSync(temp + '.tmp')
      }
    }
    return { path, installed: !remove, notice: remove ? '请重新启动 OpenCode 服务。' : notice }
  } catch (error) {
    if (action !== 'inspect') throw error
    return { path, installed: false, invalid: true, notice: error.message }
  }
}

function parse(raw) {
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

const MAX = 2 * 1024 * 1024
const stat = (file) => lstatSync(file, { throwIfNoEntry: false })
const visible = (part) =>
  part?.type === 'text' && !part.synthetic && !part.ignored && typeof part.text === 'string'

// V1 uses part.data for both roles. V2 stores user.text inline and allows
// assistant.content to follow ordered session_part rows after a migration.
function* rows(db, v2, options) {
  const { cursors, since, filterCwd, tables, path } = options
  const table = v2 ? 'session_message' : 'message'
  const parts = v2 ? 'session_part' : 'part'
  const sessions = v2 ? 'session_v2' : 'session'
  if (!tables.has(table) || !tables.has(sessions)) return
  const key = path + ':' + table
  const cursor = cursors?.get(key)
  const from = cursor?.since <= since ? Math.max(since, cursor.time) : since
  let time = from
  const seen = new Set()
  const hasParent = db
    .prepare('PRAGMA table_info(' + sessions + ')')
    .all()
    .some((c) => c.name === 'parent_id')
  const updated = db
    .prepare('PRAGMA table_info(' + table + ')')
    .all()
    .some((c) => c.name === 'time_updated')
  const timestamp = updated ? 'max(m.time_updated,m.time_created)' : 'm.time_created'
  const sql =
    'SELECT m.id, m.data, m.session_id, m.time_created, s.directory,' +
    timestamp +
    ' AS changed' +
    (v2 ? ',m.type' : '') +
    ' FROM ' +
    table +
    ' m JOIN ' +
    sessions +
    ' s ON m.session_id=s.id WHERE ' +
    timestamp +
    '>=? AND m.time_created>=? AND octet_length(m.data)<=?' +
    (hasParent ? ' AND s.parent_id IS NULL' : '') +
    (v2 ? " AND m.type IN ('user','assistant')" : '')
  const lookup =
    tables.has(parts) &&
    db.prepare(
      'SELECT data FROM ' +
        parts +
        ' WHERE message_id=? AND octet_length(data)<=?' +
        (v2 ? " AND type='text' ORDER BY ordinal" : ' ORDER BY id'),
    )
  for (const row of db.prepare(sql).iterate(from, since, MAX)) {
    if (!row.directory || !isAbsolute(row.directory) || !filterCwd(row.directory)) continue
    const data = parse(row.data)
    const role = v2 ? row.type : data?.role
    if (
      !data ||
      data.synthetic ||
      data.ignored ||
      data.summary === true ||
      !['user', 'assistant'].includes(role)
    )
      continue
    const chunks = []
    if (v2 && role === 'user') {
      if (typeof data.text === 'string') chunks.push(data.text)
    } else {
      if (lookup) {
        for (const part of lookup.iterate(row.id, MAX)) {
          const value = parse(part.data)
          if (visible(v2 ? { type: 'text', ...value } : value)) chunks.push(value.text)
        }
      }
      if (v2 && Array.isArray(data.content))
        for (const part of data.content) if (visible(part)) chunks.push(part.text)
    }
    const text = chunks.join('\n').trim()
    if (
      !text ||
      /\[CoAgent:memory\]|<(?:system-reminder|thinking|reasoning|tool_result|hook_context)\b/i.test(text)
    )
      continue
    if (row.changed > time) {
      time = row.changed
      seen.clear()
    }
    const fingerprint = createHash('sha256').update(row.id).update(text).digest('hex')
    if (row.changed === time) seen.add(fingerprint)
    if (cursor?.time === row.changed && cursor.seen.has(fingerprint)) continue
    yield { agent: 'opencode', session: row.session_id, cwd: row.directory, at: row.time_created, role, text }
  }
  cursors?.set(key, { since, time, seen })
}

export async function* openCodeHistory(
  home,
  { since = 0, cursors, filterCwd = () => true, onIssue = () => {} } = {},
) {
  const { db: path } = paths(home)
  if (!isAbsolute(path)) {
    onIssue('OpenCode 的 OPENCODE_DB 不是本机绝对路径，已跳过历史读取。')
    return
  }
  let db
  try {
    const info = stat(path)
    if (!info?.isFile()) return
    const wal = stat(path + '-wal')
    const revision = [since, info.ino, info.mtimeMs, info.size, wal?.mtimeMs, wal?.size].join(':')
    if (cursors?.get(path) === revision) return
    const live = wal && stat(path + '-shm')
    db = new DatabaseSync(pathToFileURL(path).href + (live ? '?mode=ro' : '?mode=ro&immutable=1'), {
      readOnly: true,
    })
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF')
    const tables = new Set(
      db
        .prepare("SELECT name FROM sqlite_schema WHERE type='table'")
        .all()
        .map((row) => row.name),
    )
    if (!tables.has('message') && !tables.has('session_message')) throw Error('Unknown schema')
    for (const v2 of [true, false]) yield* rows(db, v2, { cursors, since, filterCwd, tables, path })
    cursors?.set(path, revision)
  } catch {
    onIssue('OpenCode 本机历史数据库无法只读打开或表结构不兼容，已跳过。')
  } finally {
    db?.close()
  }
}
