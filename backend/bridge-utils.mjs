import { hookFiles } from './connectors.mjs'
import { isDeepStrictEqual } from 'node:util'

export function shellCommand(argv, shell = 'auto') {
  if (shell === 'auto') shell = process.platform === 'win32' ? 'powershell' : 'sh'
  if (
    !Array.isArray(argv) ||
    !argv.length ||
    argv.some((value) => typeof value !== 'string' || /[\0\r\n]/.test(value))
  )
    throw Error('不支持的启动参数')
  if (shell === 'cmd') {
    if (argv.some((s) => /["%!]/.test(s))) throw Error('cmd 启动路径中不能有双引号、% 或 !')
    return argv.map((s) => '"' + s + '"').join(' ')
  }
  if (!['powershell', 'sh'].includes(shell)) throw Error('未知的命令环境')
  const ps = shell === 'powershell'
  const quote = (s) => "'" + s.replaceAll("'", ps ? "''" : "'\\''") + "'"
  return (ps ? '& ' : '') + argv.map(quote).join(' ')
}

const object = (v) => v && typeof v === 'object' && !Array.isArray(v)
function identity(h) {
  if (!object(h) || h.type !== 'command' || typeof h.command !== 'string') return
  // Match only CoAgent launcher entries. Do not claim another program with the same display name.
  const cmd = h.command
    .replace(/^.*?powershell\.exe -NoProfile -NonInteractive -Command "(& .+)"$/i, '$1')
    .replaceAll("'\\''", "''")
  const args = Array.isArray(h.args)
    ? h.args
    : [...cmd.matchAll(/(?:^|\s)(?:'((?:[^']|'')*)'|"([^"]*)"|(\S+))(?=\s|$)/g)].map(
        (m) => m[1] ?? m[2] ?? m[3],
      )
  const index = args.findIndex((s, i) => s === 'hook' && i >= 1 && /(?:^|[\\/])main\.mjs$/i.test(args[i - 1]))
  if (index < 0 || args.length < index + 4) return
  return args.slice(index + 1, index + 4)
}

// Keep existing JSONC, including unrelated keys, comments and matcher groups.
export function jsonHooks(before, remove, { events, path = ['hooks'], version }) {
  const { parse, put, remove: drop } = hookFiles
  if (before === null && remove) return null
  const bom = before?.startsWith('\uFEFF') ? '\uFEFF' : ''
  let text = before === null ? '{}' : before.slice(bom.length)
  const original = parse(text)
  if (version !== undefined) {
    if (original.version !== undefined && original.version !== version)
      throw Error('钩子版本不兼容，已保留原配置')
    if (!remove && original.version === undefined) text = put(text, ['version'], version)
  }
  let existing = original
  for (const part of path) {
    existing = existing?.[part]
    if (existing !== undefined && !object(existing)) throw Error('已有钩子格式不兼容')
  }
  for (const [event, handler] of Object.entries(events)) {
    const location = [...path, event]
    const groups = existing?.[event] ?? []
    if (!Array.isArray(groups) || existing?.[event] === null) throw Error(event + ' 的钩子必须是数组')
    let found = false
    for (let i = groups.length - 1; i >= 0; i--) {
      const g = groups[i]
      if (!Array.isArray(g?.hooks) || g.hooks.some((h) => !object(h)))
        throw Error(event + ' 包含不兼容的钩子组')
      let left = g.hooks.length
      for (let j = left - 1; j >= 0; j--) {
        const current = g.hooks[j]
        const same = isDeepStrictEqual(structuredClone(current), structuredClone(handler))
        const expected = identity(handler)
        if (!same && (!expected || !isDeepStrictEqual(identity(current), expected))) continue
        const key = [...location, i, 'hooks', j]
        if (!remove && !found && !g.matcher) {
          found = true
          if (!same) text = put(text, key, handler)
        } else {
          left--
          text = drop(text, left ? key : [...location, i])
        }
      }
    }
    if (!remove && !found) text = put(text, [...location, -1], { hooks: [handler] })
    if (remove && groups.length && path.reduce((v, k) => v?.[k], parse(text))?.[event]?.length === 0)
      text = drop(text, location)
  }
  const changed = parse(text)
  const subtree = path.reduce((v, k) => v?.[k], changed)
  if (
    remove &&
    path.length &&
    subtree &&
    Object.keys(subtree).length === 0 &&
    text !== before.slice(bom.length)
  )
    text = drop(text, path)
  if (before === null) return JSON.stringify(parse(text), null, 2) + '\n'
  parse(text)
  return bom + text
}
