import { lstatSync, realpathSync, readdirSync, statSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { scope, check, directory } from './store.mjs'

// Cursor's directory slug is lossy. Never turn its hyphens back into path separators.
function buckets(home) {
  const base = join(home, '.cursor', 'projects')
  if (!lstatSync(base, { throwIfNoEntry: false })?.isDirectory()) return []
  const canonical = realpathSync(base)
  return readdirSync(base, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .flatMap((e) => {
      const dir = join(base, e.name, 'agent-transcripts')
      if (
        !lstatSync(dir, { throwIfNoEntry: false })?.isDirectory() ||
        relative(join(canonical, e.name, 'agent-transcripts'), realpathSync(dir))
      )
        return []
      return [{ bucket: e.name, dir }]
    })
}
export function cursorBuckets(store, home) {
  const g = store.forAgent('cursor')
  check(g?.history, '请先将 Cursor 加入互联组并开启历史导入')
  const bindings = store.all('SELECT * FROM cursor_paths WHERE gid=?', g.id)
  const list = buckets(home)
  const removed = bindings.filter((b) => !list.some((c) => c.bucket === b.bucket))
  return {
    items: [...list, ...removed].map(({ bucket }) => ({
      bucket,
      cwd: bindings.find((b) => b.bucket === bucket)?.cwd || '',
    })),
  }
}
export function bindCursor(store, home, { bucket, cwd }) {
  const { items } = cursorBuckets(store, home)
  const g = store.forAgent('cursor')
  check(
    items.some((e) => e.bucket === bucket),
    '请选择 Cursor 历史目录',
  )
  const dir = directory(cwd)
  if (cwd)
    check(
      dir && scope(g, dir) && statSync(dir, { throwIfNoEntry: false })?.isDirectory(),
      '请选择共享范围内的现有项目目录',
    )
  // Leave all other projects, their pinned records and live hook entries alone.
  if (items.find((e) => e.bucket === bucket)?.cwd === dir) return
  store.run(
    "DELETE FROM memory WHERE gid=? AND agent='cursor' AND source='history' AND id IN (SELECT memory_id FROM cursor_records WHERE bucket=?)",
    g.id,
    bucket,
  )
  if (cwd) store.run('INSERT OR REPLACE INTO cursor_paths(bucket,cwd,gid) VALUES(?,?,?)', bucket, dir, g.id)
  else store.run('DELETE FROM cursor_paths WHERE bucket=?', bucket)
}
export async function* cursorHistory(store, g, home, { cursors, filterCwd, onIssue }) {
  if (!g.history) return
  const links = store.all('SELECT * FROM cursor_paths WHERE gid=?', g.id)
  if (!links.length) return
  for (const { bucket, dir } of buckets(home)) {
    const cwd = links.find((r) => r.bucket === bucket)?.cwd
    if (!cwd || !filterCwd(cwd)) continue
    for (const file of readdirSync(dir, { withFileTypes: true })) {
      if (file.name.startsWith('.') || (!file.isDirectory() && !file.isFile())) continue
      const path = file.isDirectory() ? join(dir, file.name, file.name + '.jsonl') : join(dir, file.name)
      if (!path.endsWith('.jsonl')) continue
      const info = lstatSync(path, { throwIfNoEntry: false })
      if (!info?.isFile() || info.nlink !== 1) continue
      if (info.size > 16 * 1024 * 1024) {
        onIssue('有单个历史文件超过 16 MiB，已跳过。')
        continue
      }
      const stat = info.size + ':' + info.mtimeMs
      if (cursors.get(path) === stat) continue
      const stream = await open(path, 'r')
      try {
        const opened = await stream.stat()
        if (opened.dev !== info.dev || opened.ino !== info.ino || opened.size !== info.size) continue
        const session = file.name.replace(/\.jsonl$/, '')
        const lines = (await stream.readFile('utf8')).split('\n')
        for (const [i, line] of lines.entries()) {
          if (!line.trim() || line.length > 2 * 1024 * 1024) continue
          let r
          try {
            r = JSON.parse(line)
          } catch {
            continue
          }
          if (!['user', 'assistant'].includes(r?.role) || r.isMeta || r.isSidechain) continue
          const parts = r.message?.content
          if (!Array.isArray(parts)) continue
          let text = parts
            .filter((b) => b?.type === 'text' && !b.hidden && !b.isMeta && typeof b.text === 'string')
            .map((b) => b.text)
            .join('\n')
          if (r.role === 'user') text = text.match(/<user_query>([\s\S]*?)<\/user_query>/)?.[1] || ''
          if (!text || /<(?:system|developer|thinking|tool_result|environment_context)\b/i.test(text))
            continue
          const at = Date.parse(r.timestamp) || Math.trunc(info.mtimeMs) - lines.length + i
          yield { agent: 'cursor', session, cwd, at, role: r.role, text, bucket }
        }
        cursors.set(path, stat)
      } finally {
        await stream.close()
      }
    }
  }
}
