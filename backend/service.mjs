import { statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { agents, standard, names, check, Store, groupConfig, scope, directory } from './store.mjs'
import { bridgeFor, capabilities, enabled, inspectBridge, planBridges, applyBridge } from './bridges.mjs'
import { hookFiles } from './connectors.mjs'
import { readHistory } from './history.mjs'
import {
  installed as clientsFor,
  discover,
  discoverAsync,
  present,
  observeDiscovery,
  discoveryStatus,
  dismissDiscovery,
  register,
  unregister,
  config,
  directoryList,
  extensionConfig,
} from './registry.mjs'
import { openCodeHistory } from './opencode.mjs'
import { cursorBuckets, bindCursor, cursorHistory } from './cursor-history.mjs'
import { mcpConfig } from './mcp-config.mjs'
import { Desk } from './desk.mjs'
import { deskSessions, latestRecall, resumeNext } from './resume.mjs'
import { readProjectFile } from './files.mjs'
import { previewOffice } from './office.mjs'
import { pickFolder, closePicker } from './picker.mjs'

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
  constructor(data, home, initialDiscovery = discover(home)) {
    this.data = data
    this.home = home
    this.store = new Store(data)
    this.discovery = initialDiscovery
    try {
      observeDiscovery(this.store, initialDiscovery)
    } catch (error) {
      // A temporary writer lock must not prevent connecting to the service.
      // The next discovery tick retries the pending snapshot.
      if (error.code !== 'ERR_SQLITE_ERROR' || ![5, 6].includes(error.errcode & 255)) {
        this.store.close()
        throw error
      }
    }
    this.desk = new Desk(this.store)
    this.cursors = new Map()
    this.sync = { running: false, count: 0, last: null, issues: [] }
    this.epoch = 0
  }
  command(agent) {
    return hookCommand(this.data, this.home, agent)
  }
  updateDiscovery(evidence) {
    const added = observeDiscovery(this.store, evidence)
    this.discovery = evidence
    return added
  }
  async refreshDiscovery() {
    if (this.closed || this.discovering) return
    this.discovering = true
    const previous = this.discovery
    try {
      const evidence = await discoverAsync(this.home)
      // A manual rescan or the catalog may have published a newer snapshot.
      if (!this.closed && this.discovery === previous) this.updateDiscovery(evidence)
    } finally {
      this.discovering = false
    }
  }
  state() {
    const { store: s, home } = this
    const groups = s.groups()
    const counts = s.all('SELECT agent,count(*) AS n FROM memory GROUP BY agent')
    const clients = clientsFor(s, this.discovery).map((client) => {
      const { id } = client
      const info = capabilities(id)
      const group = groups.find((g) => g.members.includes(id))
      let status
      try {
        status = bridgeFor(id)
          ? inspectBridge(id, home, cli(this.data, this.home, id, 'hook'), group?.roots || [])
          : agents.includes(id)
            ? config('inspect', id, home, this.command(id))
            : { installed: false, notice: client.hint }
      } catch (e) {
        status = { installed: false, notice: e.message, invalid: true }
      }
      const contact = s.one('SELECT at,evt FROM contact WHERE agent=?', id)
      const recall = latestRecall(s, id, group)
      return {
        id,
        name: client.name,
        ...info,
        canResume: info.native,
        recall,
        active: bridgeFor(id) ? enabled(id, group) : !!(info.native && group && (group.live || group.inject)),
        delivered:
          recall?.at ?? s.one('SELECT at FROM delivery WHERE agent=? AND gid=?', id, group?.id || '')?.at,
        removable: !standard.includes(id),
        url: client.url,
        detected: !!this.discovery.get(id),
        detection: this.discovery.get(id) || null,
        present: present(this.discovery.get(id)),
        discovered: !!client.discovered,
        count: counts.find((r) => r.agent === id)?.n || 0,
        ...status,
        contact,
      }
    })
    return {
      groups,
      clients,
      ...discoveryStatus(s, clients, groups),
      picker: ['win32', 'darwin'].includes(process.platform),
      encryption: s.encryption,
      running: this.desk.active?.job.agent || null,
      dark: s.one("SELECT value FROM preferences WHERE key='dark'")?.value === 1,
      motion: s.one("SELECT value FROM preferences WHERE key='motion'")?.value !== 0,
      sync: this.sync,
      data: this.data,
      projects: s.all(
        'SELECT gid,project,count(*) AS n,max(at) AS at FROM memory GROUP BY gid,project ORDER BY at DESC',
      ),
      total: counts.reduce((n, r) => n + r.n, 0),
    }
  }
  // Recheck installation evidence before writing from a preselection. An
  // uninstall between two background scans must not recreate client files.
  async withInstallations(ids, apply) {
    check(
      Array.isArray(ids) && ids.length && ids.length <= 32 && new Set(ids).size === ids.length,
      '请选择有效的成员',
    )
    const previous = this.discovery
    const evidence = await discoverAsync(this.home)
    check(!this.closed, '本机服务已关闭')
    if (this.discovery === previous) this.updateDiscovery(evidence)
    check(
      ids.every((id) => present(evidence.get(id)) && present(this.discovery.get(id))),
      '本机安装情况已变化，请重新检测并核对成员。',
    )
    return apply()
  }
  repairClient({ id, updated, ids }) {
    return this.withInstallations(ids, () => {
      const { groups, clients } = this.state()
      const group = groups.find((g) => g.id === id)
      check(group && !group.paused && group.updated === updated, '互联组已变化，请刷新后重试')
      check(
        ids.every(
          (agent) =>
            group.members.includes(agent) &&
            clients.some((c) => c.id === agent && c.active && !c.installed && !c.invalid),
        ),
        '仅可修复当前组内缺失的配置',
      )
      // Reuse transactional file edits, never save the partial group or
      // detach other members. Only the stored roots and options are trusted.
      return this.applyConfiguration(null, { ...group, members: ids }, false, null)
    })
  }
  configure(input, remove = false, preview = false) {
    const { store: s } = this
    const groups = s.groups(),
      old = groups.find((g) => g.id === input.id)
    if (remove) check(old, '互联组不存在')
    const available = clientsFor(s, this.discovery)
    const next = remove
      ? null
      : groupConfig(
          input,
          groups,
          available.map((c) => c.id),
        )
    return this.applyConfiguration(old, next, preview, available)
  }
  applyConfiguration(old, next, preview, available) {
    const { store: s, home } = this
    if (next)
      for (const r of next.roots)
        check(statSync(r, { throwIfNoEntry: false })?.isDirectory(), '指定的项目目录不存在')
    const activate = next && (next.live || next.inject) ? next.members.filter((a) => agents.includes(a)) : []
    const plan = planBridges(home, (id) => cli(this.data, home, id, 'hook'), old, next)
    // A previous install can still own hooks at a different launcher path.
    // Snapshot every target before touching any client, including DSH's patch.
    const native = activate.flatMap((id) => {
      try {
        return config('plan', id, home, this.command(id))
      } catch (e) {
        throw Error(names[id] + ' · ' + e.message)
      }
    })
    const paths = [...native, ...plan.install].map((f) => f.path)
    const keys = process.platform === 'win32' ? paths.map((p) => p.toLowerCase()) : paths
    check(new Set(keys).size === paths.length, '多个接入指向同一文件')
    if (preview) {
      return {
        paths,
        detach: plan.detach.map((f) => f.path),
        warnings: plan.warnings,
      }
    }
    const installed = [],
      written = [],
      warnings = plan.warnings
    try {
      for (const file of plan.install) {
        if (file.before === file.after) continue
        applyBridge(file, this.data)
        written.push(file)
      }
      for (const file of native) {
        hookFiles.applyFile(file)
        if (file.before !== file.after) installed.push(file)
      }
      for (const file of native)
        check(hookFiles.read(file.path) === file.after, '配置已被其他程序修改，请重试 ' + file.path)
      if (!available) return { warnings }
      s.tx(() => {
        if (!next) return s.remove(old)
        for (const client of available)
          if (client.discovered && next.members.includes(client.id)) register(s, { id: client.id })
        s.save(next)
        dismissDiscovery(s, next.members)
      })
    } catch (e) {
      for (const file of installed.reverse()) {
        try {
          hookFiles.applyFile(file, true)
        } catch {
          warnings.push(file.path)
        }
      }
      for (const file of written.reverse()) {
        try {
          applyBridge(file, this.data, true)
        } catch {
          warnings.push(file.path)
        }
      }
      throw Error(e.message + (warnings.length ? '；请检查未能恢复的配置 ' + warnings.join('、') : ''))
    }
    if (old) this.desk.clear(old.id)
    for (const file of plan.detach) {
      try {
        applyBridge(file, this.data)
      } catch (e) {
        warnings.push(file.name + ' 已停止原共享，请检查残留配置 ' + file.path + '。' + e.message)
      }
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
      // A busy database during scheduled cleanup must not take down the
      // local HTTP service or prevent the rest of the scan.
      try {
        this.desk.prune()
      } catch {
        issues.add('暂时无法更新协作任务状态，将在下次扫描时重试。')
      }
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
  api(action, p = {}, signal) {
    const s = this.store
    switch (action) {
      case 'chooseFolder':
        return pickFolder(signal).then((path) => ({ path }))
      case 'deskStatus':
        return this.desk.status()
      case 'deskSessions':
        return deskSessions(s, p)
      case 'resumeNext':
        check(capabilities(p.agent).native, '该客户端暂不支持原生会话接续')
        return resumeNext(s, p)
      case 'deskPreview':
        return this.desk.preview(p)
      case 'deskStart':
        return this.desk.start(p)
      case 'deskList':
        return this.desk.list()
      case 'deskHistory':
        return this.desk.history(p)
      case 'previewFile': {
        // Derive the directory from the original reply, never a browser-supplied root.
        const source = Number.isSafeInteger(p.id)
          ? s.one("SELECT gid,cwd,project FROM memory WHERE id=? AND role='assistant'", p.id)
          : this.desk.list().jobs.find((j) => j.id === p.id && j.state === 'done')
        const group = source && s.groups().find((g) => g.id === source.gid && !g.paused)
        check(
          group && source.cwd && scope(group, source.cwd) === source.project,
          '原回答已过期或项目范围已变更。',
        )
        return readProjectFile(s, { gid: source.gid, cwd: source.cwd, path: p.path }).then((file) => {
          if (['docx', 'xlsx', 'pptx'].includes(file.type)) {
            try {
              file.office = previewOffice(file.type, Buffer.from(file.data, 'base64'))
            } catch {
              file.warning = '文档受保护、内容过大或格式不受支持，可下载后查看。'
            }
          }
          return file
        })
      }
      case 'deskStop':
        return this.desk.stop(p.id)
      case 'deskClear':
        check(!this.desk.active, '请先停止正在运行的任务')
        if (p.gid || p.project) {
          check(
            typeof p.gid === 'string' && p.gid && typeof p.project === 'string' && p.project,
            '请选择要清空的项目',
          )
          return this.desk.clear(p.gid, p.project)
        }
        return this.desk.clear()
      case 'catalog':
        this.updateDiscovery(discover(this.home))
        return { items: directoryList(s, this.home, this.discovery) }
      case 'dismissDiscovery':
        check(
          Array.isArray(p.ids) &&
            p.ids.length > 0 &&
            p.ids.length <= 32 &&
            p.ids.every((id) => this.discovery.has(id)),
          '请选择已发现的成员',
        )
        s.tx(() => dismissDiscovery(s, p.ids, true))
        return {}
      case 'addClient':
        return s.tx(() => register(s, p))
      case 'addClients': {
        check(
          Array.isArray(p.ids) &&
            p.ids.length > 0 &&
            p.ids.length <= 32 &&
            p.ids.every((id) => typeof id === 'string' && id),
          '请选择要添加的成员',
        )
        return s.tx(() => ({ items: p.ids.map((id) => register(s, { id })) }))
      }
      case 'removeClient': {
        if (bridgeFor(p.id))
          check(
            !inspectBridge(p.id, this.home, cli(this.data, this.home, p.id, 'hook'), []).installed,
            '请先移除互联配置',
          )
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
      case 'theme':
        check(typeof p.dark === 'boolean')
        s.run("INSERT OR REPLACE INTO preferences(key,value) VALUES('dark',?)", Number(p.dark))
        return {}
      case 'plan':
        return this.configure(p, false, true)
      case 'motion':
        check(typeof p.enabled === 'boolean')
        s.run("INSERT OR REPLACE INTO preferences(key,value) VALUES('motion',?)", Number(p.enabled))
        return {}
      case 'state':
        return this.state()
      case 'quickConnect':
        return this.withInstallations(p.members, () => {
          check(
            !p.id &&
              !s.groups().length &&
              p.scope === 'custom' &&
              p.history === false &&
              p.live === true &&
              p.inject === true &&
              !p.paused &&
              p.members.every((id) => capabilities(id).mode !== 'manual'),
            '请先查看配置并确认保存',
          )
          return this.configure(p)
        })
      case 'repairClient':
        return this.repairClient(p)
      case 'save':
        return this.configure(p)
      case 'remove':
        return this.configure(p, true)
      case 'pause': {
        const g = s.groups().find((g) => g.id === p.id)
        check(g, '互联组不存在')
        s.tx(() => s.save({ ...g, paused: !!p.paused }))
        if (p.paused) this.desk.clear(g.id)
        this.epoch++
        this.cursors.clear()
        void this.scan()
        return {}
      }
      case 'cleanup': {
        if (bridgeFor(p.agent)) {
          check(!s.groups().some((g) => g.members.includes(p.agent)), '请先解除该 Agent 的互联')
          const plan = planBridges(
            this.home,
            (id) => cli(this.data, this.home, id, 'hook'),
            { members: [p.agent], roots: [], inject: true },
            null,
          )
          check(!plan.warnings.length, plan.warnings.join(' '))
          for (const file of plan.detach) applyBridge(file, this.data)
          return {}
        }
        check(
          agents.includes(p.agent) && !s.groups().some((g) => g.members.includes(p.agent)),
          '请先解除该 Agent 的互联',
        )
        return config('remove', p.agent, this.home, this.command(p.agent))
      }
      case 'scan': {
        const added = this.updateDiscovery(discover(this.home))
        void this.scan(true)
        return { added }
      }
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
        const client = clientsFor(s, this.discovery).find((c) => c.id === p.agent)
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
    this.desk.clear()
    closePicker()
    this.epoch++
    this.store.close()
  }
}
