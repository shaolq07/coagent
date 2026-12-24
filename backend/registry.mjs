import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, delimiter, isAbsolute } from 'node:path'
import { randomUUID } from 'node:crypto'
import { capabilities } from './bridges.mjs'
import { names, standard, check } from './store.mjs'
import { catalog } from './catalog.mjs'
import { historyRoots } from './history.mjs'
import { openCodeRoots, openCodeConfig } from './opencode.mjs'
import { cursorConfig } from './cursor.mjs'
import * as hooks from './connectors.mjs'
import { findCli } from './runner.mjs'

const native = {
  cursor: {
    id: 'cursor',
    name: 'Cursor',
    bin: ['cursor', 'cursor-agent'],
    dirs: ['.cursor/projects', '.cursor/hooks.json'],
    url: 'https://cursor.com/docs/agent/hooks',
    hint: '通过会话钩子接续工作，首轮可能错过上下文。旧记录需绑定项目。',
  },
  opencode: {
    id: 'opencode',
    name: 'OpenCode',
    bin: ['opencode'],
    dirs: ['.config/opencode'],
    url: 'https://opencode.ai/docs/plugins/',
    hint: '在用户配置目录写入本地插件，重启 OpenCode 后生效。',
  },
}
const listed = [...Object.values(native), ...catalog]
export function detect(home, c) {
  const { id } = c
  let roots = []
  try {
    roots = id === 'opencode' ? openCodeRoots(home) : historyRoots(id, home)
  } catch {
    /* Invalid configuration is reported separately on the connection page. */
  }
  if (roots.some(existsSync) || c.dirs?.some((p) => existsSync(join(home, p)))) return true
  if (home !== homedir()) return false
  if ((id === 'dsh' || id === 'antigravity') && findCli(id)) return true
  const bins = c.bin || [{ antigravity: 'agy' }[id] || id]
  return (process.env.PATH || '')
    .split(delimiter)
    .filter(isAbsolute)
    .some((p) => bins.some((bin) => ['', '.exe', '.cmd'].some((s) => existsSync(join(p, bin + s)))))
}
export function installed(store) {
  const defaults = standard.map((id) => ({ id, name: names[id] }))
  return [
    ...defaults,
    ...store.all('SELECT * FROM clients ORDER BY rowid').map(
      (c) =>
        listed.find((r) => r.id === c.id) || {
          ...c,
          custom: true,
          bin: [],
          format: 'mcpServers',
          hint: '在支持本地 stdio 的客户端中添加 MCP 服务器。请将生成的字段合并到已有配置。',
        },
    ),
  ]
}
export function directoryList(store, home) {
  const ids = installed(store).map((c) => c.id)
  return listed
    .filter((c) => !ids.includes(c.id))
    .map((c) => ({ ...c, ...capabilities(c.id), detected: detect(home, c) }))
}
export function register(store, p) {
  const list = installed(store)
  check(list.length < 32, '已达到 32 个客户端上限')
  const item = p.id
    ? listed.find((c) => c.id === p.id)
    : { id: 'local-' + randomUUID(), name: typeof p.name === 'string' ? p.name.trim() : '' }
  check(
    item && item.name.length > 0 && item.name.length <= 40 && !/[\x00-\x1f]/.test(item.name),
    '请输入 1 到 40 个字符的客户端名称',
  )
  const same = (c) => c.name.toLowerCase() === item.name.toLowerCase()
  check(!list.some(same) && !list.some((c) => c.id === item.id), '该客户端已添加')
  check(p.id || !listed.some(same), '已有同名预设，请从目录中选择')
  store.run('INSERT INTO clients(id,name) VALUES(?,?)', item.id, item.name)
  return { id: item.id, name: item.name }
}
export function unregister(store, id) {
  check(!standard.includes(id), '基础客户端始终可用，可以取消勾选')
  check(!store.groups().some((g) => g.members.includes(id)), '请先将该客户端移出互联组')
  store.run('DELETE FROM contact WHERE agent=?', id)
  store.run('DELETE FROM clients WHERE id=?', id)
  return {}
}
export function config(action, id, home, command) {
  if (id === 'cursor') return cursorConfig(action, home, command)
  if (id === 'opencode') return openCodeConfig(action, home, command)
  return hooks[{ inspect: 'inspect', install: 'install', remove: 'uninstall' }[action]](id, home, command)
}
export function extensionConfig(client, command, args) {
  const { id, hint, format } = client
  const entry = { command, args }
  if (id === 'cursor')
    return (
      '将以下条目合并到 .cursor/mcp.json 的同名字段中，保留其他服务器。\n\n' +
      JSON.stringify({ mcpServers: { coagent: entry } }, null, 2)
    )
  if (id === 'opencode')
    return (
      '将以下条目合并到 opencode.json 的 mcp 字段，保留其他服务器。\n\n' +
      JSON.stringify(
        { mcp: { coagent: { type: 'local', command: [command, ...args], enabled: true } } },
        null,
        2,
      )
    )
  if (format === 'command') return hint + '\n\n' + JSON.stringify(entry, null, 2)
  const key = format === 'servers' ? 'servers' : 'mcpServers'
  return (
    hint +
    '\n\n' +
    JSON.stringify({ [key]: { coagent: key === 'servers' ? { type: 'stdio', ...entry } : entry } }, null, 2)
  )
}
