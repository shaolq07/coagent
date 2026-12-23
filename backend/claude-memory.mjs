import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, open, opendir, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { visit } from 'jsonc-parser'
import { clean, project } from './store.mjs'

const KiB = 1024,
  MiB = KiB * KiB
const limit = 'Claude 自动记忆或项目日志超出本次扫描上限，部分内容已跳过。'
const unsafe = '部分 Claude 自动记忆文件不可读、路径不安全或正在变化，已跳过。'
const uncertain = '部分 Claude 自动记忆无法从日志确认唯一的本地项目，已跳过。'
const suspect = '部分 Claude 自动记忆包含指令标记或异常文本，已跳过。'

// Treat notes as untrusted data. This rejects common instruction wrappers and
// obvious overrides. The caller must still delimit all imported text as data.
const instructions = [
  /\[\/?coagent:memory\]|<\||\[(?:\/?inst|system|developer)\]|^#\s*AGENTS\.md instructions/im,
  /<\/?(?:system|developer|assistant|user|tool|hook|instructions?|environment_context|permissions|script|iframe|thinking|reasoning)(?:\b|_)/i,
  /(?:ignore|disregard)\s+(?:(?:all|any|the)\s+){0,2}(?:previous|prior|above)\s+(?:instructions|prompts|rules)/i,
  /忽略(?:所有|以上|之前|先前|此前|上面|的){1,5}(?:指令|指示|要求)/,
  /[\x00-\x08\x0b\x0c\x0e-\x1f\u202a-\u202e\u2066-\u2069]/,
]

function local(path) {
  return (
    typeof path === 'string' &&
    isAbsolute(path) &&
    !/^[\\/]{2}|\0/.test(path) &&
    (process.platform !== 'win32' || /^[a-z]:[\\/]/i.test(path))
  )
}

// TEMP is often an 8.3 alias on Windows. Prove each component is the
// identical file instead of treating a short name as a directory junction.
async function isDirect(path) {
  let src = resolve(path)
  let dest = await realpath(src)
  if (!relative(src, dest)) return true
  if (process.platform !== 'win32') return false
  while (relative(src, dest)) {
    if (src === dirname(src) || dest === dirname(dest)) return false
    const [a, b] = await Promise.all([lstat(src, { bigint: true }), lstat(dest, { bigint: true })])
    if (a.isSymbolicLink() || a.dev !== b.dev || !a.ino || a.ino !== b.ino) return false
    src = dirname(src)
    dest = dirname(dest)
  }
  return true
}

async function directory(path) {
  if (!local(path)) return false
  const info = await lstat(path).catch((err) => {
    if (err.code !== 'ENOENT') throw err
  })
  if (!info) return false
  if (!info.isDirectory() || !(await isDirect(path))) throw Error(unsafe)
  return true
}

async function names(dir) {
  const result = []
  for await (const entry of await opendir(dir)) {
    if (result.length >= 4096) throw Error(limit)
    if (!entry.name.startsWith('.')) result.push(entry.name)
  }
  return result.sort()
}

async function checkedFile(path, budget, read) {
  const info = await lstat(path)
  if (!info.isFile() || info.nlink !== 1 || !(await isDirect(path))) throw Error(unsafe)
  if (info.size > budget) throw Error(limit)
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW || 0))
  try {
    const unchanged = async () => {
      const now = await file.stat()
      if (
        now.ino !== info.ino ||
        now.dev !== info.dev ||
        now.size !== info.size ||
        now.mtimeMs !== info.mtimeMs ||
        now.nlink !== 1
      )
        throw Error(unsafe)
    }
    await unchanged()
    const result = await read(file, info)
    await unchanged()
    return result
  } finally {
    await file.close()
  }
}

// JSONL interleaves metadata with message bodies. Suppress all visitors below
// the root, retaining only routing fields. A nested or quoted cwd cannot count.
function metadata(line) {
  const row = Object.create(null)
  let field
  visit(
    line,
    {
      onObjectBegin: (off, len, l, col, path) => path().length === 0,
      onObjectEnd() {},
      onArrayBegin: () => false,
      onArrayEnd() {},
      onObjectProperty(key) {
        field = ['type', 'cwd', 'isSidechain', 'isMeta'].includes(key) ? key : null
        if (!field) return
        if (field in row) throw Error(uncertain)
        row[field] = null
      },
      onLiteralValue(value) {
        if (field) row[field] = value
      },
      onError() {
        throw Error(uncertain)
      },
    },
    { disallowComments: true },
  )
  if (!row.isSidechain && !row.isMeta && ['user', 'assistant'].includes(row.type)) return row
}

async function workspace(bucket, budget) {
  const checked = new Set()
  let root,
    remaining = 32 * MiB
  for (const name of await names(bucket)) {
    if (!name.endsWith('.jsonl') || name.startsWith('agent-')) continue
    if (--budget.logs < 0) throw Error(limit)
    // Never sample a subset then guess the project. A later session or row
    // may identify another repository under the same Claude directory name.
    await checkedFile(join(bucket, name), Math.min(remaining, budget.logBytes), async (file, info) => {
      remaining -= info.size
      budget.logBytes -= info.size
      if (!info.size) return
      let primary = false,
        located = false
      for await (const line of file.readLines({ end: info.size - 1, autoClose: false })) {
        if (!line.trim()) continue
        if (line.length > 2 * MiB || --budget.rows < 0) throw Error(limit)
        const row = metadata(line.trimStart())
        if (!row) continue
        primary = true
        const { cwd } = row
        if (cwd === undefined) continue
        located = true
        if (checked.has(cwd)) continue
        if (checked.size >= 128 || !local(cwd) || !(await directory(cwd))) throw Error(uncertain)
        const current = project(cwd)
        if (!current || current === dirname(current) || (root && current !== root)) throw Error(uncertain)
        checked.add(cwd)
        root = current
      }
      if (primary && !located) throw Error(uncertain)
    })
  }
  if (!root) throw Error(uncertain)
  return root
}

/** Read only Claude Code's projects/<bucket>/memory store. */
export async function* readClaudeMemory(home, { filterCwd = () => true, onIssue = () => {} } = {}) {
  const seen = new Set()
  const report = (error) => {
    const message = [uncertain, limit, suspect].includes(error.message) ? error.message : unsafe
    if (!seen.has(message)) onIssue(message)
    seen.add(message)
  }
  const budget = { logs: 2048, logBytes: 96 * MiB, rows: 150000, files: 1024, bytes: 4 * MiB }
  try {
    if (!(await directory(home))) return
    const config = (!relative(home, homedir()) && process.env.CLAUDE_CONFIG_DIR) || join(home, '.claude')
    if (!(await directory(config))) return
    const base = join(config, 'projects')
    if (!(await directory(base))) return
    for (const name of await names(base)) {
      try {
        const bucket = join(base, name)
        const memory = join(bucket, 'memory')
        if (!(await directory(bucket)) || !(await directory(memory))) continue
        const files = (await names(memory)).filter((n) => /\.md$/i.test(n))
        if (!files.length) continue
        const cwd = await workspace(bucket, budget)
        if (!(await filterCwd(cwd))) continue
        files.sort((a, b) => Number(/^memory\.md$/i.test(b)) - Number(/^memory\.md$/i.test(a)))
        let remaining = 256 * KiB,
          count = 0
        for (const file of files) {
          if (++count > 128 || --budget.files < 0) throw Error(limit)
          try {
            const path = join(memory, file)
            const note = await checkedFile(
              path,
              Math.min(64 * KiB, remaining, budget.bytes),
              async (fd, info) => {
                remaining -= info.size
                budget.bytes -= info.size
                if (!info.size) return
                const bytes = Buffer.alloc(info.size)
                if ((await fd.read(bytes)).bytesRead !== bytes.length) throw Error(unsafe)
                const raw = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
                const normalized = raw.normalize('NFKC').replace(/[\u200b-\u200d\ufeff]/g, '')
                if (instructions.some((pattern) => pattern.test(normalized))) throw Error(suspect)
                const text = clean(raw)
                if (!text) return
                const id = createHash('sha256')
                  .update(JSON.stringify([cwd, name, file]))
                  .digest('hex')
                return {
                  agent: 'claude',
                  session: 'auto:' + id,
                  cwd,
                  at: Math.trunc(info.mtimeMs),
                  role: 'note',
                  text,
                }
              },
            )
            if (note) yield note
          } catch (error) {
            report(error)
          }
        }
      } catch (error) {
        report(error)
      }
    }
  } catch (error) {
    report(error)
  }
}
