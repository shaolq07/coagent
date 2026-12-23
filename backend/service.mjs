import { statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { agents, standard, names, check, Store, groupConfig, scope, directory } from './store.mjs'
import { readHistory } from './history.mjs'
import {
  installed as clientsFor,
  detect,
  register,
  unregister,
  config,
  directoryList,
  extensionConfig,
} from './registry.mjs'
import { openCodeHistory } from './opencode.mjs'
import { cursorBuckets, bindCursor, cursorHistory } from './cursor-history.mjs'
import { mcpConfig } from './mcp-config.mjs'

export function cli(data, home, agent, mode) {
  return [
    process.execPath,
    '--disable-warning=ExperimentalWarning',
    fileURLToPath(new URL('main.mjs', import.meta.url)),
    mode,
    agent,
    data,
    home,
  ].map((p) => (process.platform === 'win32' ? p.replaceAll('\\', '/') : p))
}
export function hookCommand(data, home, agent) {
  return cli(data, home, agent, 'hook')
    .map((s) => {
      check(!/["\r\n$%!\x60]/.test(s), '启动路径含特殊字符，请移动至不含 shell 特殊字符的目录')
      return '"' + s + '"'
    })
    .join(' ')
}
export class Service {
  constructor(data, home) {
    this.data = data
    this.home = home
    this.store = new Store(data)
    this.cursors = new Map()
    this.sync = { running: false, count: 0, last: null, issues: [] }
    this.epoch = 0
  }
  command(agent) {
    return hookCommand(this.data, this.home, agent)
  }
  state() {
    const { store: s, home } = this
    const groups = s.groups()
    const counts = s.all('SELECT agent,count(*) AS n FROM memory GROUP BY agent')
    const clients = clientsFor(s).map((client) => {
      const { id } = client
      const native = agents.includes(id)
      let status
      try {
        status = native
          ? config('inspect', id, home, this.command(id))
          : { installed: false, notice: client.hint }
      } catch (e) {
        status = { installed: false, notice: e.message, invalid: true }
      }
      const contact = s.one('SELECT at,evt FROM contact WHERE agent=?', id)
      return {
        id,
        name: client.name,
        native,
        removable: !standard.includes(id),
        url: client.url,
        detected: detect(home, client),
        count: counts.find((r) => r.agent === id)?.n || 0,
        ...status,
        contact,
      }
    })
    return {
      groups,
      clients,
      motion: s.one("SELECT value FROM preferences WHERE key='motion'")?.value !== 0,
      sync: this.sync,
      data: this.data,
      projects: s.all(
        'SELECT gid,project,count(*) AS n,max(at) AS at FROM memory GROUP BY gid,project ORDER BY at DESC',
      ),
      total: counts.reduce((n, r) => n + r.n, 0),
    }
  }
  configure(input, remove = false) {
    const { store: s, home } = this
    const groups = s.groups(),
      old = groups.find((g) => g.id === input.id)
    if (remove) check(old, '互联组不存在')
    const next = remove
      ? null
      : groupConfig(
          input,
          groups,
          clientsFor(s).map((c) => c.id),
        )
    if (next)
      for (const r of next.roots)
        check(statSync(r, { throwIfNoEntry: false })?.isDirectory(), '指定的项目目录不存在')
    const activate = next && (next.live || next.inject) ? next.members.filter((a) => agents.includes(a)) : []
    const installed = [],
      warnings = []
    try {
      for (const a of activate) {
        const cmd = this.command(a)
        const exists = config('inspect', a, home, cmd).installed
        const result = config('install', a, home, cmd)
        check(result.installed, names[a] + ' 配置失败')
        if (!exists) installed.push(a)
      }
      s.tx(() => (next ? s.save(next) : s.remove(old)))
    } catch (e) {
      for (const a of installed)
        try {
          config('remove', a, home, this.command(a))
        } catch {
          warnings.push(names[a])
        }
      throw Error(e.message + (warnings.length ? '；未能移除配置 ' + warnings.join('、') : ''))
    }
    for (const a of old?.members || [])
      if (agents.includes(a) && !activate.includes(a)) {
        try {
          config('remove', a, home, this.command(a))
        } catch (e) {
          warnings.push(names[a] + ' 已停止共享，但移除配置失败。' + e.message)
        }
      }
    this.epoch++
    this.cursors.clear()
    void this.scan()
    return { group: next, warnings }
  }
  async scan(full = false) {
    if (this.closed) return
    if (full) this.cursors.clear()
    if (this.sync.running) {
      this.pending = true
      return
    }
    const epoch = this.epoch,
      store = this.store
    const issues = new Set()
    const progress = (this.sync = { running: true, count: 0, last: this.sync.last, issues: [] })
    try {
      for (const g of store.groups()) {
        if (g.paused || !(g.live || g.history)) continue
        for (const agent of g.members) {
          if (epoch !== this.epoch) return
          if (!agents.includes(agent)) continue
          const first = !this.cursors.has(agent)
          if (!first && !g.live) continue
          if (first) this.cursors.set(agent, new Map())
          const cursors = this.cursors.get(agent)
          const issue = (msg) => {
            if (issues.size < 10) issues.add(names[agent] + ' · ' + String(msg).slice(0, 250))
          }
          const dirs = new Map()
          const resolve = (cwd) => {
            if (!dirs.has(cwd)) dirs.set(cwd, scope(g, cwd))
            return dirs.get(cwd)
          }
          let batch = []
          const flush = () => {
            if (!batch.length) return
            store.tx(() => {
              for (const item of batch)
                if (store.record(g, item, 'history', resolve(item.cwd))) progress.count++
            })
            batch = []
          }
          try {
            if (
              agent === 'claude' &&
              g.history &&
              (first || Date.now() - (this.notesChecked || 0) > 180000)
            ) {
              const { readClaudeMemory } = await import('./claude-memory.mjs')
              const notes = []
              for await (const note of readClaudeMemory(this.home, {
                onIssue: issue,
                filterCwd: (cwd) => !!resolve(cwd),
              })) {
                if (epoch !== this.epoch) return
                notes.push(note)
              }
              if (epoch !== this.epoch) return
              progress.count += store.tx(() => store.updateClaudeNotes(g, notes))
              this.notesChecked = Date.now()
            }
            const opts = {
              since: g.since[agent],
              onIssue: issue,
              cursors,
              filterCwd: (cwd) => !!resolve(cwd),
            }
            const stream =
              agent === 'opencode'
                ? openCodeHistory(this.home, opts)
                : agent === 'cursor'
                  ? cursorHistory(store, g, this.home, opts)
                  : readHistory(agent, this.home, opts)
            for await (const e of stream) {
              if (epoch !== this.epoch) return
              if (e.agent !== agent) continue
              batch.push(e)
              if (batch.length >= 80) {
                flush()
                await new Promise(setImmediate)
              }
            }
            if (epoch !== this.epoch) return
            flush()
          } catch (e) {
            issue(e.message)
            this.cursors.delete(agent)
          }
        }
      }
    } catch (e) {
      issues.add(e.message)
    } finally {
      this.sync = { ...progress, running: false, issues: [...issues], last: Date.now() }
      if (this.pending) {
        this.pending = false
        void this.scan()
      }
    }
  }
  api(action, p = {}) {
    const s = this.store
    switch (action) {
      case 'catalog':
        return { items: directoryList(s, this.home) }
      case 'addClient':
        return s.tx(() => register(s, p))
      case 'removeClient': {
        if (agents.includes(p.id))
          check(!config('inspect', p.id, this.home, this.command(p.id)).installed, '请先移除互联配置')
        return s.tx(() => unregister(s, p.id))
      }
      case 'buckets':
        return cursorBuckets(s, this.home)
      case 'bind': {
        s.tx(() => bindCursor(s, this.home, p))
        this.epoch++
        this.cursors.clear()
        void this.scan()
        return {}
      }
      case 'motion':
        check(typeof p.enabled === 'boolean')
        s.run("INSERT OR REPLACE INTO preferences(key,value) VALUES('motion',?)", Number(p.enabled))
        return {}
      case 'state':
        return this.state()
      case 'save':
        return this.configure(p)
      case 'remove':
        return this.configure(p, true)
      case 'pause': {
        const g = s.groups().find((g) => g.id === p.id)
        check(g, '互联组不存在')
        s.tx(() => s.save({ ...g, paused: !!p.paused }))
        this.epoch++
        this.cursors.clear()
        void this.scan()
        return {}
      }
      case 'cleanup': {
        check(
          agents.includes(p.agent) && !s.groups().some((g) => g.members.includes(p.agent)),
          '请先解除该 Agent 的互联',
        )
        return config('remove', p.agent, this.home, this.command(p.agent))
      }
      case 'scan':
        void this.scan(true)
        return {}
      case 'list':
        return s.list(p)
      case 'pin':
        s.run('UPDATE memory SET pinned=? WHERE id=?', p.pinned ? 1 : 0, p.id)
        return {}
      case 'forget':
        s.tx(() => s.forget(p.id))
        return {}
      case 'note': {
        const g = s.forAgent(p.agent)
        check(
          g &&
            s.record(
              g,
              { agent: p.agent, cwd: p.cwd, session: 'user', role: 'note', at: Date.now(), text: p.text },
              'manual',
            ),
          '请检查互联状态、项目路径和内容是否重复',
        )
        return {}
      }
      case 'preview':
        return { text: s.context(p.agent, p.cwd, 'preview', { preview: true }) }
      case 'mcp': {
        const client = clientsFor(s).find((c) => c.id === p.agent)
        check(client, '未识别的 Agent')
        const [exe, ...args] = cli(this.data, this.home, p.agent, 'mcp')
        if (p.cwd) {
          const dir = directory(p.cwd)
          check(dir && statSync(dir, { throwIfNoEntry: false })?.isDirectory(), '请提供存在的项目绝对路径')
          args.push(dir)
        }
        return {
          text: standard.includes(p.agent)
            ? mcpConfig(p.agent, exe, args)
            : extensionConfig(client, exe, args),
        }
      }
      default:
        throw Error('未知操作')
    }
  }
  close() {
    this.closed = true
    this.epoch++
    this.store.close()
  }
}
