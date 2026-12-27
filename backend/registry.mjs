import { randomUUID } from 'node:crypto'
import { capabilities } from './bridges.mjs'
import { names, standard, check } from './store.mjs'
import { catalog } from './catalog.mjs'
import { openCodeConfig } from './opencode.mjs'
import { cursorConfig } from './cursor.mjs'
import * as hooks from './connectors.mjs'
import { discoverClients, discoverClientsAsync } from './discovery.mjs'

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
const defaults = standard.map((id) => ({ id, name: names[id] }))
const presets = [...defaults, ...listed]
const hiddenKey = (id) => 'hide-client:' + id
const discoveryKey = (id) => 'discovery:' + id

export function discover(home) {
  return discoverClients(home, presets)
}
export function discoverAsync(home) {
  return discoverClientsAsync(home, presets)
}
export function present(kind) {
  return kind === 'cli' || kind === 'desktop' || kind === 'extension'
}

// Only persist presence transitions, never install locations. A missing row
// means first launch (or upgrade), so existing installs form a quiet baseline.
const absent = 0,
  seen = 1,
  pending = 2,
  skipped = 3
export function observeDiscovery(store, evidence) {
  const previous = new Map(
    store.all("SELECT key,value FROM preferences WHERE key GLOB 'discovery:*'").map((r) => [r.key, r.value]),
  )
  const changes = []
  const added = []
  let members
  for (const { id } of presets) {
    const key = discoveryKey(id)
    const before = previous.get(key)
    let after = absent
    if (present(evidence.get(id))) {
      after = before === skipped ? skipped : before === absent || before === pending ? pending : seen
      if (after === pending) {
        members ??= new Set(store.groups().flatMap((g) => g.members))
        if (members.has(id) || store.one('SELECT 1 FROM preferences WHERE key=?', hiddenKey(id))) after = seen
        else if (before === absent) added.push(id)
      }
    }
    if (after !== before) changes.push([key, after])
  }
  if (changes.length)
    store.tx(() => {
      for (const [key, value] of changes)
        store.run('INSERT OR REPLACE INTO preferences(key,value) VALUES(?,?)', key, value)
    })
  return added
}
export function discoveryStatus(store, clients, groups) {
  const keys = new Map(
    store.all("SELECT key,value FROM preferences WHERE key GLOB 'discovery:*'").map((r) => [r.key, r.value]),
  )
  const newIds = [],
    skippedIds = []
  for (const c of clients) {
    if (!c.present || groups.some((g) => g.members.includes(c.id))) continue
    const value = keys.get(discoveryKey(c.id))
    if (value === pending) newIds.push(c.id)
    if (value === skipped) skippedIds.push(c.id)
  }
  return { newIds, skippedIds }
}
export function dismissDiscovery(store, ids, skip = false) {
  for (const id of ids)
    store.run(
      'UPDATE preferences SET value=? WHERE key=? AND value IN (?,?)',
      skip ? skipped : seen,
      discoveryKey(id),
      pending,
      skipped,
    )
}
export function installed(store, discovery) {
  const saved = [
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
  if (!discovery || saved.length >= 32) return saved
  const hidden = new Set(
    store.all("SELECT key FROM preferences WHERE key GLOB 'hide-client:*'").map((r) => r.key),
  )
  // Unsaved candidates never participate in history import or hooks. Only a
  // user's explicit add/save turns one into a persistent client record.
  const candidates = listed.filter(
    (c) =>
      discovery.get(c.id) &&
      !hidden.has(hiddenKey(c.id)) &&
      !saved.some((s) => s.id === c.id || s.name.toLowerCase() === c.name.toLowerCase()),
  )
  return [...saved, ...candidates.slice(0, 32 - saved.length).map((c) => ({ ...c, discovered: true }))]
}
export function directoryList(store, home, evidence = discover(home)) {
  const ids = installed(store).map((c) => c.id)
  const visible = new Set(
    installed(store, evidence)
      .filter((c) => c.discovered)
      .map((c) => c.id),
  )
  return listed
    .filter((c) => !ids.includes(c.id))
    .map((c) => ({
      ...c,
      ...capabilities(c.id),
      discovered: visible.has(c.id),
      detected: !!evidence.get(c.id),
      detection: evidence.get(c.id),
      present: present(evidence.get(c.id)),
    }))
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
  if (p.id) {
    store.run('DELETE FROM preferences WHERE key=?', hiddenKey(item.id))
    dismissDiscovery(store, [item.id])
  }
  return { id: item.id, name: item.name }
}
export function unregister(store, id) {
  check(!standard.includes(id), '基础客户端始终可用，可以取消勾选')
  check(!store.groups().some((g) => g.members.includes(id)), '请先将该客户端移出互联组')
  store.run('DELETE FROM contact WHERE agent=?', id)
  store.run('DELETE FROM clients WHERE id=?', id)
  if (listed.some((c) => c.id === id)) {
    store.run('INSERT OR REPLACE INTO preferences(key,value) VALUES(?,1)', hiddenKey(id))
    dismissDiscovery(store, [id])
  }
  return {}
}
export function config(action, id, home, command) {
  if (id === 'cursor') return cursorConfig(action, home, command)
  if (id === 'opencode') return openCodeConfig(action, home, command)
  return hooks[{ inspect: 'inspect', install: 'install', remove: 'uninstall', plan: 'plan' }[action]](
    id,
    home,
    command,
  )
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
