import { dirname, isAbsolute, join, relative } from 'node:path'
import { lstatSync } from 'node:fs'
import { bridges as cli } from './cli-bridges.mjs'
import { bridges as ide } from './ide-bridges.mjs'
import { bridges as plugins } from './plugin-bridges.mjs'
import { guided } from './guided.mjs'
import { agents, scope, check } from './store.mjs'
import { catalog } from './catalog.mjs'
import { hookFiles } from './connectors.mjs'
import { nativeContext } from './resume.mjs'

const all = Object.assign(Object.create(null), cli, ide, plugins, guided)
export const bridgeFor = (id) => all[id]
export function capabilities(id) {
  const b = all[id]
  const history = agents.includes(id)
  const native = history || !!(b && !b.lookup)
  return {
    native,
    history,
    live: history || !!b?.live,
    projectOnly: !!b?.projectOnly,
    usesRoots: !!(b?.projectOnly || b?.usesRoots),
    mode: history ? 'native' : b?.lookup ? (id === 'jetbrains' ? 'rule' : 'guided') : b ? 'hook' : 'manual',
    method: history
      ? '自动接入'
      : b?.lookup
        ? id === 'jetbrains'
          ? '项目规则'
          : '自动配置 MCP'
        : b
          ? id === 'cline' || id === 'amp'
            ? '首轮插件'
            : '会话钩子'
          : '手动 MCP',
    ...(b ? { notice: b.notice } : {}),
  }
}
export function enabled(id, g) {
  const b = all[id]
  return !!(g && g.members.includes(id) && b && (g.inject || (g.live && b.live)))
}
export function filesFor(id, home, argv, roots = []) {
  const b = all[id]
  if (!b || (b.projectOnly && !roots.length)) return []
  const files = b.files(home, argv, roots)
  for (const f of files) {
    check(isAbsolute(f.path), '接入需要绝对配置路径')
    f.project = roots.some((root) => {
      const p = relative(root, f.path)
      return !!p && !p.startsWith('..') && !isAbsolute(p)
    })
  }
  return files
}
function read(f) {
  // Do not follow project-owned junctions or symlinks into unrelated settings.
  for (let p = dirname(f.path); dirname(p) !== p; p = dirname(p)) {
    const st = lstatSync(p, { throwIfNoEntry: false })
    if (st?.isSymbolicLink()) throw Error('配置目录为链接，已跳过 ' + p)
  }
  const st = lstatSync(f.path, { throwIfNoEntry: false })
  if (st?.size > 4 * 1024 * 1024) throw Error('配置文件大于 4 MiB，已保留原文件')
  return hookFiles.read(f.path)
}
export function inspectBridge(id, home, argv, roots) {
  const info = capabilities(id)
  const files = filesFor(id, home, argv, roots)
  const path = files.map((f) => f.path).join('\n')
  try {
    const installed =
      !!files.length &&
      files.every((f) => {
        const before = read(f)
        return before !== null && f.edit(before, false) === before
      })
    return { installed, path, notice: info.notice }
  } catch (e) {
    return { installed: false, invalid: true, path, notice: e.message }
  }
}

// Compute all edits without touching disk. Back out completed writes in reverse
// order if a client changed a file, installation failed or SQLite rolled back.
export function planBridges(home, argv, old, next) {
  const install = [],
    detach = [],
    warnings = []
  const paths = new Set()
  for (const id of new Set([...(next?.members || []), ...(old?.members || [])])) {
    if (!all[id]) continue
    const name = catalog.find((c) => c.id === id).name
    if (enabled(id, next)) {
      try {
        const files = filesFor(id, home, argv(id), next.roots)
        check(files.length, '请选择「指定目录」并填写项目路径')
        for (const f of files) {
          check(!paths.has(f.path), '多个接入指向同一文件')
          paths.add(f.path)
          const before = read(f),
            after = f.edit(before, false)
          check(typeof after === 'string' && after.length > 0, '未生成有效的配置')
          install.push({ ...f, id, name, before, after })
        }
      } catch (e) {
        throw Error(name + ' · ' + e.message)
      }
    }
    if (!enabled(id, old)) continue
    try {
      for (const f of filesFor(id, home, argv(id), old.roots)) {
        if (paths.has(f.path)) continue
        try {
          const before = read(f)
          if (before === null) continue
          const after = f.edit(before, true)
          if (after !== before) detach.push({ ...f, id, name, before, after })
        } catch (e) {
          warnings.push(name + ' · 请检查残留配置 ' + f.path + '。' + e.message)
        }
      }
    } catch (e) {
      warnings.push(name + ' · 请检查残留配置。' + e.message)
    }
  }
  return { install, detach, warnings }
}
export function applyBridge(file, data, rollback = false) {
  const { path, before, after } = file
  const expected = rollback ? after : before
  if (read(file) !== expected) throw Error('配置已被其他程序改动。请重新检查 ' + path)
  hookFiles.replace(path, expected, rollback ? before : after, join(data, 'backups'))
}
export function handleBridge(store, id, input, extra, env = process.env) {
  const b = all[id]
  if (!b?.decode || !input || typeof input !== 'object') return
  const result = b.decode(input, env, extra)
  if (!result) return
  const { cwd, session, event, prompt, reply } = result
  if (
    typeof cwd !== 'string' ||
    !isAbsolute(cwd) ||
    typeof session !== 'string' ||
    !session.trim() ||
    session.length > 200 ||
    !['start', 'prompt', 'reply'].includes(event)
  )
    return
  return store.tx(() => {
    const group = store.forAgent(id)
    if (!enabled(id, group) || !scope(group, cwd)) return
    const at = Date.now()
    if (b.live) {
      for (const [role, text] of [
        ['user', prompt],
        ['assistant', reply],
      ]) {
        if (typeof text === 'string') store.record(group, { agent: id, cwd, at, session, role, text })
      }
    }
    const eligible = group.inject && (event === 'start' || (event === 'prompt' && b.promptContext !== false))
    const context = eligible
      ? nativeContext(store, group, id, cwd, session, { delta: event === 'prompt', prompt })
      : ''
    const output = context ? b.encode(context, input) : undefined
    const evt = output
      ? '已返回上下文'
      : event === 'start'
        ? '会话启动'
        : event === 'prompt'
          ? '收到提问'
          : '回合结束'
    store.run('INSERT OR REPLACE INTO contact(agent,at,evt) VALUES(?,?,?)', id, at, evt)
    if (output) store.run('INSERT OR REPLACE INTO delivery(agent,at,gid) VALUES(?,?,?)', id, at, group.id)
    return output
  })
}
