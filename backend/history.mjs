import { createHash } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { lstat, open, readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, win32 } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { constants, createZstdDecompress, zstdDecompressSync } from 'node:zlib'

const MAX_ROW = 2 * 1024 * 1024
const DB_SLICE_MS = 12
const ZSTD = { params: { [constants.ZSTD_d_windowLogMax]: 27 } }

export function historyRoots(agent, home = homedir()) {
  const env = home === homedir() ? process.env : {}
  switch (agent) {
    case 'codex':
      return [env.CODEX_HOME || join(home, '.codex')]
    case 'claude':
      return [join(env.CLAUDE_CONFIG_DIR || join(home, '.claude'), 'projects')]
    case 'dsh':
      return [join(env.DSH_HOME || join(home, '.dsh'), 'sessions')]
    case 'antigravity':
      return ['antigravity', 'antigravity-cli', 'antigravity-ide'].map((name) => join(home, '.gemini', name))
    default:
      return []
  }
}

// Use only a logged working directory, never an encoded project name or a path in a message.
function directory(value) {
  if (typeof value !== 'string' || value.includes('\0') || value.length > 32768) return ''
  if (value.startsWith('file:')) {
    try {
      value = fileURLToPath(value)
    } catch {
      return ''
    }
  }
  value = value.replace(/^\\\\\?\\UNC\\/i, '\\\\').replace(/^\\\\\?\\/, '')
  return value.startsWith('/') || win32.isAbsolute(value) ? value : ''
}

function visible(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .filter(
      (b) =>
        ['text', 'Text', 'input_text', 'output_text'].includes(b?.type) &&
        typeof b.text === 'string' &&
        !b.hidden &&
        !b.isMeta,
    )
    .map((b) => b.text)
    .join('\n')
}

// Some clients serialize bootstrapping instructions and hook output as user messages.
const internal =
  /<(?:environment_context|permissions instructions|app-context|system(?:-reminder|_message)?|local-command-\w+|command-(?:name|message|args)|task-notification|subagent_notification|turn_aborted|user_instructions|instructions|skills_instructions|skill|hook(?:[-_][\w-]+)?|developer_message|tool_result|thinking|think|reasoning|additional_metadata|settings|collaboration_mode|multi_agent_mode|ide_opened_file)\b|^# AGENTS\.md instructions\b|^\[Request interrupted by user|\[CoAgent:memory\]/i

function message(agent, ctx, time, role, content, options) {
  const at = typeof time === 'number' ? time : typeof time === 'string' ? Date.parse(time) : NaN
  if (
    !ctx.cwd ||
    typeof ctx.session !== 'string' ||
    !ctx.session ||
    !Number.isFinite(at) ||
    at < options.since ||
    at > 8.64e15
  )
    return
  const text = visible(content).trim()
  if (!text || internal.test(text) || !options.filterCwd(ctx.cwd)) return
  return { agent, session: ctx.session, cwd: ctx.cwd, at, role, text }
}

function codexItem(ctx, at, item, options) {
  if (item?.type === 'UserMessage' || item?.type === 'userMessage')
    return message('codex', ctx, at, 'user', item.content, options)
  if (item?.type === 'AgentMessage' || item?.type === 'agentMessage')
    return message('codex', ctx, at, 'assistant', item.text ?? item.content, options)
}

function codex(row, ctx, options) {
  const p = row.payload
  if (!p) return
  if (row.type === 'session_meta') {
    if (p.source?.subagent || p.source === 'subagent') ctx.skip = true
    ctx.session = typeof p.id === 'string' ? p.id : ''
    ctx.cwd = directory(p.cwd)
    if (ctx.cwd && !options.filterCwd(ctx.cwd)) ctx.skip = true
    return
  }
  let event
  if (row.type === 'event_msg') {
    if (p.type === 'item_completed') event = codexItem(ctx, row.timestamp, p.item, options)
    else if (p.type === 'user_message' || p.type === 'agent_message')
      event = message(
        'codex',
        ctx,
        row.timestamp,
        p.type === 'user_message' ? 'user' : 'assistant',
        p.message,
        options,
      )
  } else if (row.type === 'response_item' && p.type === 'message' && ['user', 'assistant'].includes(p.role)) {
    event = message('codex', ctx, row.timestamp, p.role, p.content, options)
  }
  if (!event) return
  // A rollout can contain both a response_item and the public event for the same text.
  const digest = createHash('sha256').update(event.role).update(event.text).digest('hex')
  if (ctx.digest === digest && ctx.kind !== row.type && Math.abs(ctx.at - event.at) < 60_000) return
  Object.assign(ctx, { digest, kind: row.type, at: event.at })
  return event
}

function claude(row, ctx, options) {
  if (
    !['user', 'assistant'].includes(row.type) ||
    row.isSidechain ||
    row.isMeta ||
    row.isCompactSummary ||
    row.isApiErrorMessage ||
    row.toolUseResult ||
    row.sourceToolAssistantUUID ||
    row.message?.model === '<synthetic>'
  )
    return
  if (row.message?.role && row.message.role !== row.type) return
  if (Array.isArray(row.message?.content) && row.message.content.some((b) => b?.type === 'tool_result'))
    return
  if (typeof row.sessionId === 'string' && row.sessionId !== ctx.session) {
    ctx.session = row.sessionId
    ctx.cwd = ''
  }
  if (row.cwd !== undefined) ctx.cwd = directory(row.cwd)
  return message('claude', ctx, row.timestamp, row.type, row.message?.content, options)
}

function dsh(row, ctx, options) {
  if (row.type === 'session') {
    ctx.session = typeof row.id === 'string' ? row.id : ''
    ctx.cwd = directory(row.cwd)
    ctx.skip = !!(
      row.delegationDepth ||
      row.origin === 'subagent' ||
      row.origin === 'side' ||
      !ctx.cwd ||
      !options.filterCwd(ctx.cwd)
    )
    ctx.inherited = !!row.isSeeded
    ctx.seedLength = row.seedLength || 0
    return
  }
  if (row.type === 'session/end-seed' && row.data?.inherited) ctx.inherited = false
  if (ctx.inherited || row.seq < ctx.seedLength || row.surfaceOp?.type === 'replace') return
  if (row.type !== 'user/message' && row.type !== 'assistant/message') return
  const user = row.type === 'user/message'
  const msg = user ? row.data : row.data?.message
  const source = msg?.source?.kind ?? msg?.source
  if (source && source !== (user ? 'user' : 'model')) return
  return message('dsh', ctx, row.time, user ? 'user' : 'assistant', msg?.content, options)
}

function antigravity(row, ctx, options) {
  if (row.status && row.status !== 'DONE') return
  if (!ctx.cwd) {
    ctx.cwd = directory(row.cwd ?? (row.workspacePaths?.length === 1 ? row.workspacePaths[0] : ''))
    if (!ctx.cwd) {
      options.issue('Antigravity 有会话缺少唯一的工作区信息，已跳过。')
      ctx.skip = true
      return
    }
  }
  if (row.source === 'USER_EXPLICIT' && row.type === 'USER_INPUT') {
    const text = visible(row.content)
    const request = text.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/i)
    if (!request && /<USER_REQUEST>/i.test(text)) return
    return message('antigravity', ctx, row.created_at, 'user', request?.[1] ?? text, options)
  }
  if (row.source === 'MODEL' && row.type === 'PLANNER_RESPONSE')
    return message('antigravity', ctx, row.created_at, 'assistant', row.content, options)
}

// DSH appends independent Zstandard frames. Node 24 can drop trailing frames
// in a single write, so end a chunk at each frame boundary (RFC 8878 §3.1).
// Retain at most four header bytes between reads, even for a very large frame.
async function* splitFrames(chunks) {
  let tail = Buffer.alloc(0),
    remaining = 0,
    header = true,
    checksum = 0
  for await (const chunk of chunks) {
    const data = tail.length ? Buffer.concat([tail, chunk]) : chunk
    let pos = 0,
      start = 0
    while (pos < data.length) {
      if (remaining) {
        const take = Math.min(remaining, data.length - pos)
        remaining -= take
        pos += take
      } else if (header) {
        if (pos > start) yield data.subarray(start, pos)
        start = pos
        if (data.length - pos < 5) break
        if (data.readUInt32LE(pos) !== 0xfd2fb528) throw new Error('Zstandard header')
        const flags = data[pos + 4]
        pos += 5
        checksum = flags & 4
        const single = !!(flags & 32)
        const sizeBytes = [single ? 1 : 0, 2, 4, 8][flags >>> 6]
        remaining = [0, 1, 2, 4][flags & 3] + sizeBytes + (single ? 0 : 1)
        header = false
      } else {
        if (data.length - pos < 3) break
        const block = data.readUIntLE(pos, 3)
        pos += 3
        header = !!(block & 1)
        remaining = ((block & 6) === 2 ? 1 : block >>> 3) + (header ? checksum : 0)
      }
    }
    if (pos > start) yield data.subarray(start, pos)
    tail = data.subarray(pos)
  }
  if (!header || remaining || tail.length) throw new Error('Incomplete Zstandard frame')
}

// Count bytes, not JS characters. A giant tool payload is discarded as we
// stream it; a partially written final line is retried when the file grows.
async function* records(path, cursor, size, issue) {
  const start = cursor.offset
  if (size <= start) return
  const compressed = /\.(zstd|zst)$/.test(path)
  const input = createReadStream(path, { start, end: size - 1 })
  const stream = compressed ? input.compose(splitFrames).compose(createZstdDecompress(ZSTD)) : input
  let parts = [],
    bytes = 0,
    consumed = 0,
    last
  for await (const chunk of stream) {
    if (!compressed) last = chunk.subarray(-128)
    let pos = 0
    while (pos < chunk.length) {
      const nl = chunk.indexOf(10, pos)
      const end = nl < 0 ? chunk.length : nl
      bytes += end - pos
      if (bytes <= MAX_ROW) parts.push(chunk.subarray(pos, end))
      if (nl < 0) break
      if (bytes > MAX_ROW) issue('已略过超过 2 MiB 的日志行。')
      else if (bytes) {
        const row = parse((parts.length === 1 ? parts[0] : Buffer.concat(parts, bytes)).toString('utf8'))
        if (row) yield row
        else issue('已略过非 JSON 日志行。')
      }
      consumed += bytes + 1
      parts = []
      bytes = 0
      pos = nl + 1
    }
  }
  if (bytes && bytes <= MAX_ROW) {
    const row = parse(Buffer.concat(parts, bytes).toString('utf8'))
    if (row) {
      yield row
      consumed += bytes
      bytes = 0
    }
  }
  cursor.offset = compressed ? (bytes ? start : size) : start + consumed
  if (last) {
    cursor.tailSize = last.length
    cursor.tailDigest = createHash('sha256').update(last).digest('hex')
  }
}

// A compaction can rewrite a transcript and leave a *larger* file at the same
// location. Validate the boundary without storing the source bytes in memory.
async function boundaryMatches(path, old) {
  if (!old.tailSize) return true
  const file = await open(path, 'r')
  try {
    const tail = Buffer.alloc(old.tailSize)
    await file.read(tail, 0, tail.length, old.size - tail.length)
    return old.tailDigest === createHash('sha256').update(tail).digest('hex')
  } finally {
    await file.close()
  }
}

function parse(data) {
  try {
    return JSON.parse(data)
  } catch {
    return null
  }
}

async function stat(path) {
  try {
    return await lstat(path)
  } catch (e) {
    if (e.code !== 'ENOENT') throw e
  }
}

async function entries(path, options) {
  try {
    if ((await stat(path))?.isDirectory()) return await readdir(path, { withFileTypes: true })
  } catch {
    options.issue('部分历史目录无法读取，请检查访问权限。')
  }
  return []
}

async function* readLog(path, parser, options, initial = {}) {
  const { issue, since, cursors } = options
  try {
    const info = await stat(path)
    if (!info?.isFile() || info.mtimeMs < since) return
    const old = cursors?.get(path)
    const { size, mtimeMs, ino, birthtimeMs } = info
    const sameFile =
      old &&
      old.ino === ino &&
      old.birthtimeMs === birthtimeMs &&
      old.since <= since &&
      old.workspace === initial.cwd
    if (sameFile && old.size === size && old.mtimeMs === mtimeMs) return
    const append = sameFile && size > old.size && !old.ctx.skip && (await boundaryMatches(path, old))
    const cursor = {
      offset: append ? old.offset : 0,
      size,
      mtimeMs,
      ino,
      birthtimeMs,
      since,
      workspace: initial.cwd,
    }
    const ctx = { ...(append ? old.ctx : initial) }
    for await (const row of records(path, cursor, size, issue)) {
      const event = parser(row, ctx, options)
      if (ctx.skip) break
      if (event) yield event
    }
    cursors?.set(path, { ...cursor, ctx })
  } catch {
    issue('部分历史日志暂时不可读或格式不支持，已跳过。')
  }
}

const dshLog = /^session(?:\.v(\d+))?\.jsonl(?:\.zstd)?$/

async function* scanLogs(dir, agent, depth, options) {
  const items = await entries(dir, options)
  let latest,
    version = -1
  for (const entry of items) {
    const path = join(dir, entry.name)
    if (entry.isDirectory() && depth && !entry.name.startsWith('.') && !entry.name.includes('~deleting-')) {
      yield* scanLogs(path, agent, depth - 1, options)
    } else if (entry.isFile()) {
      if (agent === 'codex' && /^rollout-.*\.jsonl(?:\.zst)?$/.test(entry.name))
        yield* readLog(path, codex, options)
      if (agent === 'claude' && entry.name.endsWith('.jsonl') && !entry.name.startsWith('agent-'))
        yield* readLog(path, claude, options, { session: entry.name.slice(0, -6) })
      if (agent === 'dsh') {
        const match = entry.name.match(dshLog)
        if (match && Number(match[1] || 0) > version) {
          version = Number(match[1] || 0)
          latest = path
        }
      }
    }
  }
  if (latest) yield* readLog(latest, dsh, options)
}

function* query(path, sql, params, options) {
  let db
  try {
    // Opening a closed WAL database with readOnly alone still creates -wal
    // and -shm files. Use immutable mode unless both sidecars already exist.
    const live = existsSync(path + '-wal') && existsSync(path + '-shm')
    const uri = pathToFileURL(path).href + (live ? '?mode=ro' : '?mode=ro&immutable=1')
    db = new DatabaseSync(uri, { readOnly: true })
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF')
    yield* db.prepare(sql).iterate(...params)
  } catch {
    options.dbError = true
    options.issue('部分历史数据库正在使用或版本不兼容，已跳过。')
  } finally {
    db?.close()
  }
}

// The WAL may receive new events without any change in the main file's mtime.
async function* changedRows(path, sql, options) {
  const info = await stat(path)
  if (!info?.isFile()) return
  const wal = await stat(path + '-wal')
  const revision = [info.ino, info.size, info.mtimeMs, wal?.size, wal?.mtimeMs].join('/')
  const old = options.cursors?.get(path)
  const resume = old && old.ino === info.ino && info.size >= old.size && old.since <= options.since
  if (resume && old.revision === revision) return
  const since = resume ? Math.max(options.since, old.at) : options.since
  let at = since
  const seen = new Set()
  // The service yields after batches of accepted messages. Other projects
  // and tool events can fill a whole database without producing such a batch.
  // Pause this read-only iterator outside the service's write transactions.
  let deadline = performance.now() + DB_SLICE_MS
  for (const row of query(path, sql, [since, MAX_ROW], options)) {
    if (performance.now() >= deadline) {
      await new Promise(setImmediate)
      deadline = performance.now() + DB_SLICE_MS
    }
    if (typeof row.session !== 'string' || !Number.isFinite(row.at)) continue
    if (row.at > at) {
      at = row.at
      seen.clear()
    }
    if (row.at === at || (resume && row.at === old.at)) {
      const id = createHash('sha256').update(row.session).update(row.data).digest('hex')
      if (row.at === at) seen.add(id)
      if (resume && row.at === old.at && old.seen.has(id)) continue
    }
    yield row
  }
  if (!options.dbError)
    options.cursors?.set(path, { revision, ino: info.ino, size: info.size, at, seen, since: options.since })
}

async function* codexDesktop(root, options) {
  const files = (await entries(root, options)).filter((item) => item.isFile()).map((item) => item.name)
  const histories = files.filter((name) => /^thread_history_\d+\.sqlite$/.test(name))
  if (!histories.length) return
  const projects = new Map()
  for (const name of files.filter((name) => /^state_\d+\.sqlite$/.test(name))) {
    const path = join(root, name)
    const columns = [...query(path, 'PRAGMA table_info(threads)', [], options)]
    const sql = columns.some((c) => c.name === 'source')
      ? 'SELECT id, cwd, source FROM threads'
      : 'SELECT id, cwd FROM threads'
    for (const { id, cwd, source } of query(path, sql, [], options))
      projects.set(id, source === 'subagent' || parse(source)?.subagent ? '' : directory(cwd))
  }
  const catalog = join(root, 'sqlite', 'codex-dev.db')
  if ((await stat(catalog))?.isFile()) {
    for (const { thread_id, cwd } of query(
      catalog,
      'SELECT thread_id, cwd FROM local_thread_catalog',
      [],
      options,
    ))
      if (!projects.has(thread_id)) projects.set(thread_id, directory(cwd))
  }
  for (const name of histories) {
    const path = join(root, name)
    const sql =
      'SELECT thread_id AS session, created_at_ms AS at, item_json AS data FROM thread_items WHERE created_at_ms >= ? AND octet_length(item_json) <= ?'
    for await (const row of changedRows(path, sql, options)) {
      const ctx = { session: row.session, cwd: projects.get(row.session) }
      if (!ctx.cwd || !options.filterCwd(ctx.cwd)) continue
      const event = codexItem(ctx, row.at, parse(row.data), options)
      if (event) yield event
    }
  }
}

async function* antigravityLogs(root, options) {
  const brain = join(root, 'brain')
  const sessions = (await entries(brain, options)).filter((entry) => entry.isDirectory())
  if (!sessions.length) {
    if ((await stat(join(root, 'conversations')))?.isDirectory())
      options.issue('未找到 Antigravity 的 JSONL 对话日志，无法从专有二进制文件导入。')
    return
  }
  const projects = new Map()
  const children = new Set()
  const db = join(root, 'conversation_summaries.db')
  if ((await stat(db))?.isFile()) {
    const columns = [...query(db, 'PRAGMA table_info(conversation_summaries)', [], options)]
    const parent = columns.some((c) => c.name === 'parent_conversation_id') ? ', parent_conversation_id' : ''
    for (const row of query(
      db,
      'SELECT conversation_id, workspace_uris' + parent + ' FROM conversation_summaries',
      [],
      options,
    )) {
      if (row.parent_conversation_id) children.add(row.conversation_id)
      const uris = parse(row.workspace_uris)
      if (Array.isArray(uris) && uris.length)
        projects.set(row.conversation_id, uris.length === 1 ? directory(uris[0]) : '')
    }
  }
  const index = join(root, 'history.jsonl')
  if (sessions.some((s) => !projects.has(s.name) && !children.has(s.name))) {
    const info = await stat(index)
    if (info?.isFile()) {
      let cached = options.cursors?.get(index)
      if (cached?.size !== info.size || cached.mtimeMs !== info.mtimeMs) {
        cached = { size: info.size, mtimeMs: info.mtimeMs, paths: new Map() }
        for await (const row of records(index, { offset: 0 }, info.size, options.issue)) {
          const cwd = directory(row.workspace)
          if (!row.conversationId || !cwd) continue
          const earlier = cached.paths.get(row.conversationId)
          cached.paths.set(row.conversationId, earlier === undefined || earlier === cwd ? cwd : '')
        }
        options.cursors?.set(index, cached)
      }
      for (const [id, cwd] of cached.paths) {
        if (!projects.has(id)) projects.set(id, cwd)
      }
    }
  }
  for (const { name: session } of sessions) {
    if (children.has(session)) continue
    const cwd = projects.get(session)
    if (cwd === '') {
      options.issue('Antigravity 有会话缺少唯一的工作区信息，已跳过。')
      continue
    }
    if (cwd && !options.filterCwd(cwd)) continue
    const logs = join(brain, session, '.system_generated', 'logs')
    const full = join(logs, 'transcript_full.jsonl')
    const path = (await stat(full))?.isFile() ? full : join(logs, 'transcript.jsonl')
    yield* readLog(path, antigravity, options, { session, cwd })
  }
}

async function* dshDatabase(root, options) {
  const path = join(root, '.segments', 'sessions.sqlite')
  const sql =
    "SELECT e.session_id AS session, s.cwd, e.type, e.time AS at, e.codec, e.data FROM session_events e JOIN session_summary s USING(session_id) WHERE e.type IN ('user/message', 'assistant/message') AND e.time >= ? AND e.seq >= s.inherited_count AND coalesce(s.origin,'') NOT IN ('subagent','side') AND octet_length(e.data) <= ?"
  for await (const row of changedRows(path, sql, options)) {
    const ctx = { session: row.session, cwd: directory(row.cwd) }
    if (!ctx.cwd || !options.filterCwd(ctx.cwd)) continue
    try {
      if (row.codec === 1)
        row.data = zstdDecompressSync(row.data, { ...ZSTD, maxOutputLength: MAX_ROW }).toString('utf8')
      const event = dsh({ type: row.type, time: row.at, data: parse(row.data) }, ctx, options)
      if (event) yield event
    } catch {
      options.issue('部分 DSH 消息无法解压，已跳过。')
    }
  }
}

/** A caller-owned cursor Map is valid for one unchanged project selection. */
export async function* readHistory(
  agent,
  home,
  { since = 0, onIssue = () => {}, filterCwd = () => true, cursors } = {},
) {
  const reported = new Set()
  const options = {
    since,
    filterCwd,
    cursors,
    issue(text) {
      if (!reported.has(text)) onIssue(text)
      reported.add(text)
    },
  }
  for (const root of historyRoots(agent, home)) {
    try {
      if (!(await stat(root))?.isDirectory()) continue
      if (agent === 'codex') {
        yield* scanLogs(join(root, 'sessions'), agent, 3, options)
        yield* scanLogs(join(root, 'archived_sessions'), agent, 3, options)
        yield* codexDesktop(root, options)
      } else if (agent === 'antigravity') yield* antigravityLogs(root, options)
      else {
        yield* scanLogs(root, agent, agent === 'claude' ? 1 : 2, options)
        if (agent === 'dsh') yield* dshDatabase(root, options)
      }
    } catch {
      options.issue('部分历史记录无法读取，请检查目录与客户端版本。')
    }
  }
}
