import React, { useEffect, useState, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { FlowField, Wires, useReducedMotion, tap } from './Motion'
import { Aurora } from './Aurora'
import { WorkspaceFrame } from './WorkspaceFrame'
import { Desk, FolderButton, folderPath } from './Desk'
import { summary } from './Markdown'
import { Reply, FileWindow } from './FileView'
import ContextView, { sourceNames } from './ContextView'
import {
  PanelsTopLeft,
  Network,
  Layers,
  BookOpen,
  Database,
  Plus,
  Check,
  X,
  ArrowRight,
  Menu,
  Search,
  Pin,
  Trash2,
  Bot,
  ChevronLeft,
  RefreshCw,
  CircleCheck,
  Pause,
  Play,
  Folder,
  ShieldCheck,
  Pencil,
  Monitor,
  ChevronRight,
  PlugZap,
  RotateCcw,
  Waves,
  Moon,
  Sun,
} from 'lucide-react'
import codex from '@lobehub/icons-static-svg/icons/codex-color.svg'
import claude from '@lobehub/icons-static-svg/icons/claude-color.svg'
import antigravity from '@lobehub/icons-static-svg/icons/antigravity-color.svg'
import dsh from '@lobehub/icons-static-svg/icons/deepseek-color.svg'
import '@fontsource/ibm-plex-sans/latin-400.css'
import '@fontsource/ibm-plex-sans/latin-500.css'
import '@fontsource/ibm-plex-sans/latin-600.css'
import './style.css'
import './motion.css'
import { Directory, McpGuide, CursorBindings } from './Directory'
import './directory.css'
import './glass.css'
import cursor from '@lobehub/icons-static-svg/icons/cursor.svg'
import opencode from '@lobehub/icons-static-svg/icons/opencode.svg'
import gemini from '@lobehub/icons-static-svg/icons/gemini-color.svg'
import copilot from '@lobehub/icons-static-svg/icons/githubcopilot.svg'
import cline from '@lobehub/icons-static-svg/icons/cline.svg'
import kiro from '@lobehub/icons-static-svg/icons/kiro-color.svg'
import trae from '@lobehub/icons-static-svg/icons/trae-color.svg'
import kimi from '@lobehub/icons-static-svg/icons/kimi-color.svg'
import qwen from '@lobehub/icons-static-svg/icons/qwen-color.svg'
import qoder from '@lobehub/icons-static-svg/icons/qoder-color.svg'
import codebuddy from '@lobehub/icons-static-svg/icons/codebuddy-color.svg'
import devin from '@lobehub/icons-static-svg/icons/windsurf.svg'
import goose from '@lobehub/icons-static-svg/icons/goose.svg'
import amp from '@lobehub/icons-static-svg/icons/amp-color.svg'
import vibe from '@lobehub/icons-static-svg/icons/mistral-color.svg'
import openhands from '@lobehub/icons-static-svg/icons/openhands-color.svg'
const icons = {
  codex,
  claude,
  antigravity,
  dsh,
  cursor,
  opencode,
  gemini,
  copilot,
  cline,
  kiro,
  trae,
  kimi,
  qwen,
  qoder,
  codebuddy,
  devin,
  goose,
  amp,
  vibe,
  openhands,
}
const pages = [
  ['network', 'Agent 互联', Network],
  ['desk', '协作台', PanelsTopLeft],
  ['memory', '共享记忆', Layers],
  ['health', '连接检查', PlugZap],
  ['help', '使用指南', BookOpen],
]
const previewId = new URLSearchParams(location.hash.slice(1)).get('preview')
const token =
  !previewId && (new URLSearchParams(location.hash.slice(1)).get('token') || sessionStorage.keyCoagent)
if (token) {
  sessionStorage.keyCoagent = token
  history.replaceState(null, '', '/')
}
const probes = new Set(['state', 'deskStatus', 'deskPreview', 'deskList', 'deskHistory', 'deskSessions'])
const offline = '暂时无法连接本机服务。若持续无法连接，请从托盘或启动程序重新打开 CoAgent。'
async function api(action, p = {}, signal) {
  const read = probes.has(action)
  // The picker has its own 90 s server deadline. Keep an independent browser
  // deadline in case the local service stalls while the dialog is open.
  const ms = read ? 15_000 : action === 'chooseFolder' ? 95_000 : action === 'deskStart' ? 30_000 : 0
  const controller = new AbortController()
  const cancel = () => controller.abort()
  if (signal?.aborted) cancel()
  else signal?.addEventListener('abort', cancel, { once: true })
  const timer = ms && setTimeout(() => controller.abort(), ms)
  let r, d
  try {
    r = await fetch('/api/' + action, {
      method: 'POST',
      signal: controller.signal,
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(p),
    })
    d = await r.json()
  } catch (e) {
    if (signal?.aborted) throw e
    // A lost acknowledgement may mean the job already exists. Never replay it.
    if (action === 'deskStart') throw Error('未收到发送确认。请先查看任务记录，避免重复发送。')
    const timeout = controller.signal.aborted
    const message = timeout
      ? action === 'chooseFolder'
        ? '目录选择超时，请粘贴本机路径或重新选择。'
        : '本机服务响应超时。'
      : e instanceof TypeError || e instanceof SyntaxError
        ? offline
        : e.message
    throw Object.assign(Error(message), { retryable: read })
  } finally {
    if (timer) clearTimeout(timer)
    signal?.removeEventListener('abort', cancel)
  }
  if (!r.ok) {
    const message =
      r.status === 403
        ? '此窗口的连接已失效，请从托盘或启动程序重新打开 CoAgent。'
        : r.status === 413
          ? '请求内容过长，请缩短后重试。'
          : d.error || offline
    throw Object.assign(Error(message), { status: r.status, retryable: read && r.status >= 500 })
  }
  return d
}
const time = (n) => (n ? new Date(n).toLocaleString('zh-CN', { hour12: false }) : '尚无记录')
const groupOf = (data, a) => data.groups.find((g) => g.members.includes(a))
const status = (c, g) =>
  g?.paused
    ? '已暂停'
    : c.contact?.evt === 'MCP'
      ? 'MCP 已调用'
      : c.mode === 'rule' && c.installed
        ? '规则就绪 · 需配置 MCP'
        : c.mode === 'guided' && c.installed
          ? '等待 MCP 检索'
          : c.native && c.active && c.installed && c.delivered
            ? '已返回上下文'
            : !c.native
              ? g
                ? c.mode === 'manual'
                  ? '待配置 MCP'
                  : c.active
                    ? '需检查配置'
                    : '自动检索已关闭'
                : c.method
              : c.contact && c.installed
                ? '已收到回调'
                : c.installed
                  ? '等待回调'
                  : g && c.active
                    ? '需修复配置'
                    : g
                      ? c.history && g.history
                        ? '仅导入历史'
                        : '自动接入已关闭'
                      : c.detected
                        ? '已检测到'
                        : '未检测到'
const detectionNames = { cli: '命令行', desktop: '桌面应用', extension: '扩展', profile: '本机配置' }
const available = (c) => c.present && !c.invalid
const clientNames = (clients) => clients.map((c) => c.name).join('、')
function blank(data) {
  return {
    name: data.groups.length ? '互联组 ' + (data.groups.length + 1) : '默认互联组',
    members: data.groups.length
      ? []
      : data.clients
          .filter((c) => available(c) && !data.skippedIds.includes(c.id) && !data.newIds.includes(c.id))
          .map((c) => c.id),
    scope: 'custom',
    roots: [],
    history: false,
    live: true,
    inject: true,
    paused: false,
  }
}
const rootText = (g) => g.roots.join('\n')
const scopes = { project: '同一项目', custom: '指定目录', global: '全局共享' }
const titles = {
  history: ['导入已有记忆', '读取所选 Agent 的本地历史对话'],
  live: ['持续同步', '自动记录后续提问和回复'],
  inject: ['自动加载上下文', '在原客户端接续讨论，记忆可能发往模型服务'],
}
function Logo({ id, size = 28 }) {
  if (id && !icons[id])
    return <Bot className="logo" aria-hidden="true" style={{ width: size, height: size }} />
  return (
    <img className="logo" data-agent={id} alt="" width={size} height={size} src={icons[id] || '/mark.svg'} />
  )
}
function Dialog({ title, children, close, foot }) {
  const ref = useRef()
  useEffect(() => {
    const el = ref.current
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return
        e.preventDefault()
        close()
      }}
    >
      <div className="row">
        <h2>{title}</h2>
        <button className="icon" aria-label="关闭" onClick={close}>
          <X />
        </button>
      </div>
      <div className="dialogcontent">{children}</div>
      {foot && <footer>{foot}</footer>}
    </dialog>
  )
}
function App() {
  const field = useRef({})
  const deskSession = useRef({ drafts: new Map(), locations: new Map() })
  const reduced = useReducedMotion()
  const [data, put] = useState(),
    [page, setPage] = useState('network'),
    [draft, setDraft] = useState(),
    [dirty, dirtySet] = useState(false),
    [busy, lock] = useState(false)
  const [modal, show] = useState(),
    [error, fail] = useState(''),
    [connectionError, setConnectionError] = useState(''),
    [message, say] = useState(''),
    [nav, toggleNav] = useState(false)
  const timer = useRef(),
    serial = useRef(0),
    applied = useRef(0),
    [query, search] = useState(''),
    [filter, filterSet] = useState({})
  const toast = (text) => {
    clearTimeout(timer.current)
    say(text)
    timer.current = setTimeout(() => say(''), 4500)
  }
  const refresh = async () => {
    const n = ++serial.current
    let d
    try {
      d = await api('state')
    } catch (e) {
      if (n > applied.current) setConnectionError(e.message)
      throw e
    }
    // A scheduled poll may start during save. Apply its predecessor until
    // the newer response actually arrives, so Desk opens the saved group.
    if (n > applied.current) {
      applied.current = n
      setConnectionError('')
      put(d)
      setDraft((old) => {
        if (!old) return d.groups.find((g) => !g.paused) || d.groups[0] || blank(d)
        // A new, unsaved candidate can disappear after a rescan or catalog refresh.
        const members = old.members.filter((id) => d.clients.some((c) => c.id === id))
        return members.length === old.members.length ? old : { ...old, members }
      })
    }
    return d
  }
  // Schedule the next read after the previous one settles. Stacked polls
  // could otherwise occupy all loopback connections while starting up.
  const probing = useRef(false)
  const probe = async () => {
    if (probing.current) return
    probing.current = true
    try {
      await refresh()
    } catch {
      // refresh reports the connection separately from action errors.
    } finally {
      probing.current = false
    }
  }
  useEffect(() => {
    let live = true,
      timer
    const poll = async () => {
      await probe()
      if (live) timer = setTimeout(poll, 4500)
    }
    void poll()
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [])
  useEffect(() => {
    const key = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'k' && !document.querySelector('dialog')) {
        e.preventDefault()
        setPage('memory')
        setTimeout(() => document.getElementById('search')?.focus())
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])
  async function run(fn) {
    if (busy) return
    lock(true)
    fail('')
    try {
      await fn()
    } catch (e) {
      show(null)
      fail(e.message)
    } finally {
      lock(false)
    }
  }
  const close = () => show(null)
  const change = (patch) => {
    setDraft({ ...draft, ...patch })
    dirtySet(true)
  }
  const select = (g) => {
    if (g.id) deskSession.current.group = g.id
    setDraft(g)
    dirtySet(false)
    setPage('network')
    toggleNav(false)
  }
  const go = (key) => {
    setPage(key)
    toggleNav(false)
    fail('')
  }
  const choose = (g) => {
    if (dirty)
      show({
        title: '放弃未保存的选择？',
        body: '切换互联组会丢弃这次编辑。',
        confirm: '放弃并切换',
        ok: () => select(g),
      })
    else select(g)
  }
  if (!data || !draft)
    return (
      <div className="center">
        <Logo size={44} />
        {connectionError || '正在连接本机服务…'}
        {connectionError && <button onClick={probe}>重新连接</button>}
      </div>
    )
  const active = data.groups.find((g) => g.id === draft.id)
  const d = data
  const openDesk = (group) => {
    const session = deskSession.current
    session.group = group.id
    if (!group.members.includes(session.agent)) session.agent = group.members[0]
    close()
    go('desk')
  }
  const canAdd = d.clients.filter((c) => !groupOf(d, c.id)).length >= 2
  const doScan = () =>
    run(async () => {
      const scan = await api('scan')
      const next = await refresh()
      const found = next.clients.filter(available)
      toast(
        scan?.added?.length
          ? '新发现 ' +
              next.clients
                .filter((c) => scan.added.includes(c.id))
                .map((c) => c.name)
                .join('、')
          : '在本机检测到 ' + found.length + ' 个 Agent，可在「Agent 互联」选择成员',
      )
    })
  const addClient = () =>
    show({
      title: '添加 Agent',
      body: (
        <Directory
          api={api}
          Logo={Logo}
          add={async (p) => {
            const items = p.ids ? (await api('addClients', p)).items : [await api('addClient', p)]
            const next = await refresh()
            const kept = draft.members.filter((id) => next.clients.some((c) => c.id === id))
            change({ members: [...new Set([...kept, ...items.map((c) => c.id)])] })
            close()
            go('network')
            toast(
              '已勾选 ' +
                (items.length === 1 ? items[0].name : items.length + ' 个成员') +
                '，保存互联组后生效',
            )
          }}
        />
      ),
    })
  const removeClient = (c) =>
    show({
      title: '从列表移除 ' + c.name + '？',
      body: '只移除 CoAgent 中的身份。请在客户端手动删除已复制的 MCP 条目。',
      confirm: '确认移除',
      danger: true,
      ok: async () => {
        await api('removeClient', { id: c.id })
        if (draft.members.includes(c.id))
          setDraft({ ...draft, members: draft.members.filter((id) => id !== c.id) })
        if (filter.agent === c.id) filterSet({ ...filter, agent: '' })
        await refresh()
        toast('已移除 ' + c.name)
      },
    })
  const picked = d.clients.filter((c) => draft.members.includes(c.id))
  const newcomers = d.clients.filter((c) => d.newIds.includes(c.id) && !draft.members.includes(c.id))
  const autoClients = picked.filter((c) => c.history)
  const confirmSave = (enterDesk = false, quick = false) =>
    run(async () => {
      const request = { ...draft, roots: draft.roots.map((s) => s.trim()).filter(Boolean) }
      const plan = await api('plan', request)
      const save = async (quick = false) => {
        const result = await api(quick ? 'quickConnect' : 'save', request)
        await refresh()
        select(result.group)
        if (enterDesk && !result.group.paused) {
          openDesk(result.group)
          if (result.warnings.length) fail(result.warnings.join(' '))
          return
        }
        if (result.warnings.length) fail(result.warnings.join(' '))
        show({
          title: '已保存互联设置',
          secondary: !request.paused
            ? {
                label: '去协作台',
                action: () => openDesk(result.group),
              }
            : null,
          body: (
            <>
              <p>按客户端提示完成首次授权，再到「连接检查」核对回调和记忆来源。</p>
              {request.live &&
                request.inject &&
                !request.paused &&
                picked.filter((c) => c.canResume).length > 1 && (
                  <p>完成一轮讨论后，换一位成员，在同一项目新开会话说「继续」。</p>
                )}
              {draft.history && draft.members.includes('cursor') && (
                <p>在 Cursor 一栏点击「绑定历史目录」，选择要导入的项目。</p>
              )}
              {d.clients
                .filter((c) => draft.members.includes(c.id) && (!c.native || draft.live || draft.inject))
                .map((c) => (
                  <p key={c.id}>
                    <b>{c.name}</b>　{c.notice}
                  </p>
                ))}
            </>
          ),
          confirm: '去检查连接',
          ok: () => go('health'),
        })
      }
      if (quick && !plan.warnings.length && !plan.detach.length) return save(true)
      show({
        title: active ? '保存互联设置' : '建立互联组',
        body: (
          <>
            <p>
              <b>{draft.members.map((a) => d.clients.find((c) => c.id === a)?.name || a).join('、')}</b>{' '}
              将按「
              {scopes[draft.scope]}」共享。{draft.scope === 'global' && '成员可跨项目读取记忆。'}
            </p>
            <p>
              {autoClients.length > 0 &&
                (draft.history
                  ? '将导入可读取的历史提问和回复。'
                  : active?.history
                    ? '关闭历史导入会清除已导入的旧历史。'
                    : '不导入旧对话。')}
              {draft.history && draft.members.includes('claude')
                ? '包括可确定项目归属的 Claude 自动记忆文件。'
                : ''}
              {draft.scope === 'project' && '在本机索引所有可识别的项目，自动加载只匹配当前项目。'}
              {draft.scope === 'custom' && '仅索引下列目录及子目录。'}
            </p>
            {draft.scope === 'custom' && (
              <div className="fileList">
                {request.roots.map((path, i) => (
                  <code key={i}>{path}</code>
                ))}
              </div>
            )}
            <p>
              {draft.inject
                ? '已开启自动加载。支持的客户端会收到同组对话摘录，可能随提问发往模型服务。'
                : '不自动注入记忆。协作台可逐次选择附带资料。'}
              {plan.paths.length ? '将自动配置下列文件。已有配置会先备份，首次使用可能需在客户端授权。' : ''}
            </p>
            {plan.warnings.map((warning) => (
              <p key={warning}>{warning}</p>
            ))}
            {picked.some((c) => !c.present && c.mode !== 'manual') && (
              <p>
                未确认安装{' '}
                {picked
                  .filter((c) => !c.present && c.mode !== 'manual')
                  .map((c) => c.name)
                  .join('、')}
                。保存仍可能为这些成员创建配置，请确认它们已安装。
              </p>
            )}
            {plan.paths.length > 0 && (
              <div className="fileList">
                {plan.paths.map((p) => (
                  <code key={p}>{p}</code>
                ))}
              </div>
            )}
            {plan.detach.length > 0 && (
              <p>
                将移除旧接入项
                {plan.detach.map((p) => (
                  <code key={p}>{p}</code>
                ))}
              </p>
            )}
            {picked.some((c) => c.usesRoots) && draft.scope === 'custom' && (
              <p>项目钩子可能包含本机路径，请勿提交到代码仓库。</p>
            )}
            {picked.some((c) => c.mode === 'guided') && draft.inject && (
              <p>Zed 和 goose 将注册 MCP 服务，并添加首轮检索提示。实际调用由模型决定。</p>
            )}
            {picked.some((c) => c.mode === 'rule') && draft.inject && (
              <p>JetBrains 只会创建项目规则，首次仍需在 IDE 中添加 MCP。</p>
            )}
            {picked.some((c) => c.mode === 'manual') && <p>自定义客户端仍需在「连接检查」复制 MCP 配置。</p>}
            {picked.some((c) => c.mode === 'hook') && (
              <p>新接入的工具从启用后开始共享，不会导入旧聊天。部分工具只支持同步提问。</p>
            )}
            {draft.history && draft.members.includes('cursor') && (
              <p>导入 Cursor 旧记录前，需在「连接检查」绑定历史目录。</p>
            )}
            {active && <p>移出成员会清除它在组内的索引。更换范围时，超出范围的记忆会被清除。</p>}
            <p>{draft.live && '会在本机记录新问答。'}客户端也可能自行读取项目文件。请勿在敏感项目中试用。</p>
          </>
        ),
        confirm: enterDesk ? '保存并进入协作台' : '确认并保存',
        ok: () => save(),
      })
    })
  const navigate = (id) => {
    if (id === 'desk' && dirty) {
      go('network')
      if (
        draft.members.length < 2 ||
        draft.paused ||
        !draft.name.trim() ||
        (draft.scope === 'custom' && !rootText(draft).trim())
      )
        return toast('请先完善并保存互联组，协作台会使用已启用的成员。')
      return confirmSave(true)
    }
    if (id === 'desk' && page === 'network' && active) return openDesk(active)
    if (id === 'network' && !dirty) {
      const current = data.groups.find((g) => g.id === deskSession.current.group)
      if (current) return select(current)
    }
    go(id)
  }
  const remove = () =>
    show({
      title: '解除「' + active.name + '」的互联？',
      body: '删除此组的本地索引、消息和 CoAgent 钩子。各客户端原有的对话不受影响。若配置了可选 MCP，请手动移除对应条目。',
      confirm: '解除互联',
      danger: true,
      ok: async () => {
        const result = await api('remove', { id: active.id })
        const updated = await refresh()
        select(updated.groups[0] || blank(updated))
        if (result.warnings.length) fail(result.warnings.join(' '))
        else toast('已解除互联')
      },
    })
  const pause = () =>
    run(async () => {
      await api('pause', { id: active.id, paused: !active.paused })
      const updated = await refresh()
      setDraft(updated.groups.find((g) => g.id === active.id))
      toast(active.paused ? '已恢复互联' : '已暂停同步与读取')
    })
  const motion = !reduced && d.motion
  const editor = {
    active,
    d,
    draft,
    dirty,
    change,
    select,
    remove,
    pause,
    confirmSave: (quick = false) => confirmSave(false, quick),
    newcomers,
    dismiss: () =>
      run(async () => {
        await api('dismissDiscovery', { ids: newcomers.map((c) => c.id) })
        await refresh()
        toast('已跳过提醒，仍可随时在成员列表中勾选。')
      }),
    repair: (clients) =>
      run(async () => {
        await api('repairClient', { id: active.id, updated: active.updated, ids: clients.map((c) => c.id) })
        const next = await refresh()
        if (clients.some(({ id }) => !next.clients.find((c) => c.id === id)?.installed))
          throw Error('部分配置仍需检查，请打开「连接检查」查看详情。')
        toast('已修复 ' + clientNames(clients) + '。请重启相应客户端并按提示授权。')
      }),
    busy,
    motion,
    addClient,
    openDesk,
  }
  const other = { d, run, show, go, refresh, toast, query, search, filter, filterSet, busy, removeClient }
  return (
    <div
      className={
        'app ' + (d.dark ? 'night ' : 'day ') + (nav ? 'mobileOpen ' : '') + (motion ? '' : 'motionOff')
      }
      onPointerDownCapture={tap}
      onKeyDownCapture={tap}
    >
      <Aurora dark={d.dark} running={motion} field={field} />
      <div className="brand">
        <Logo size={34} />
        CoAgent
      </div>
      <header>
        <button className="icon mobile" aria-label="展开导航" onClick={() => toggleNav(!nav)}>
          <Menu />
        </button>
        <div className="crumb">
          <Monitor /> 本地工作区 <ChevronRight />
          {pages.find((p) => p[0] === page)[1]}
        </div>
        <button
          aria-label="搜索记忆"
          className="find"
          onClick={() => {
            go('memory')
            setTimeout(() => document.getElementById('search')?.focus())
          }}
        >
          <Search />
          搜索记忆<kbd>Ctrl K</kbd>
        </button>
        <div className="utilities">
          <button
            className="icon themeControl"
            title={d.dark ? '切换到浅色' : '切换到深色'}
            aria-label={d.dark ? '切换到浅色' : '切换到深色'}
            disabled={busy}
            onClick={() =>
              run(async () => {
                await api('theme', { dark: !d.dark })
                await refresh()
              })
            }
          >
            {d.dark ? <Sun /> : <Moon />}
          </button>
          <button
            className="icon motionControl"
            disabled={reduced || busy}
            title={reduced ? '已跟随系统减少动态效果' : motion ? '关闭动效' : '开启动效'}
            aria-label={motion ? '关闭动效' : '开启动效'}
            aria-pressed={!!motion}
            onClick={() =>
              run(async () => {
                await api('motion', { enabled: !motion })
                await refresh()
                toast(motion ? '已关闭动效' : '已开启动效')
              })
            }
          >
            <Waves />
          </button>
          <button className="refresh" disabled={d.sync.running || busy} onClick={doScan}>
            <RefreshCw className={d.sync.running ? 'spin' : ''} />
            {d.sync.running ? '同步中' : '重新检测'}
          </button>
        </div>
      </header>
      {nav && <button className="scrim" aria-label="关闭导航" onClick={() => toggleNav(false)} />}
      <aside>
        <FlowField rail running={motion} />
        <nav>
          {pages.slice(0, -1).map(([id, label, I]) => (
            <button className={page === id ? 'here' : ''} key={id} onClick={() => navigate(id)}>
              <I />
              {label}
              {id === 'network' && newcomers.length > 0 && (
                <span className="navActivity" title="新发现 Agent" />
              )}
              {id === 'desk' && d.running && <span className="navActivity" title="任务运行中" />}
            </button>
          ))}
        </nav>
        <div className="sidehead">
          互联组
          <button
            className="icon"
            aria-label="新建互联组"
            title={canAdd ? '新建互联组' : '至少需要两位未分组的成员'}
            disabled={!canAdd || busy}
            onClick={() => choose(blank(d))}
          >
            <Plus />
          </button>
        </div>
        {d.groups.map((g) => (
          <button className="groupLink" key={g.id} onClick={() => choose(g)}>
            <span className={'dot ' + (g.paused ? '' : 'on')} />
            <span>{g.name}</span>
            {g.paused && <Pause />}
          </button>
        ))}
        {!draft.id && (
          <button className="groupLink" onClick={() => go('network')}>
            <span className="dot" />
            <span>{draft.name || '未命名'}</span>
            <small>草稿</small>
          </button>
        )}
        <div className="bottom">
          <button onClick={() => go('help')} className={page === 'help' ? 'here' : ''}>
            <BookOpen />
            使用指南
          </button>
          <div className="local">
            <span className={connectionError ? 'dot' : 'dot on'} />
            <span>{connectionError ? '正在重连本机服务' : '本机服务运行中'}</span>
            <small>v0.5.3</small>
          </div>
        </div>
      </aside>
      <WorkspaceFrame key={page} active={page === 'network'} field={field}>
        <div className="content">
          {connectionError && (
            <div className="notice bad" role="alert">
              {connectionError}
              <button onClick={probe}>重新连接</button>
            </div>
          )}
          {error && (
            <div className="notice bad" role="alert">
              {error}
              <button className="icon" onClick={() => fail('')}>
                <X />
              </button>
            </div>
          )}
          {d.encryption?.cleanupPending && (
            <div className="notice bad" role="alert">
              旧数据库日志尚未清理。请退出旧版 CoAgent 及其客户端，再重启本应用。
            </div>
          )}
          {page === 'network' && <Builder {...editor} />}
          {page === 'desk' && <Desk {...other} api={api} Logo={Logo} session={deskSession} choose={choose} />}
          {page === 'memory' && <Memory {...other} />}
          {page === 'health' && <Health {...other} />}
          {page === 'help' && <Help {...other} />}
        </div>
      </WorkspaceFrame>
      {message && (
        <div className="toast" role="status">
          <CircleCheck />
          {message}
        </div>
      )}
      {modal && (
        <Dialog
          title={modal.title}
          close={close}
          foot={
            modal.ok && (
              <>
                {modal.secondary ? (
                  <button onClick={modal.secondary.action}>{modal.secondary.label}</button>
                ) : (
                  <button onClick={close}>取消</button>
                )}
                <button
                  disabled={busy}
                  className={modal.danger ? 'danger' : 'primary'}
                  onClick={() =>
                    run(async () => {
                      close()
                      await modal.ok()
                    })
                  }
                >
                  {modal.confirm}
                </button>
              </>
            )
          }
        >
          {modal.body}
        </Dialog>
      )}
    </div>
  )
}

function Builder({
  active,
  d,
  draft,
  dirty,
  change,
  select,
  remove,
  pause,
  confirmSave,
  newcomers,
  dismiss,
  repair,
  busy,
  motion,
  addClient,
  openDesk,
}) {
  const [renaming, rename] = useState(false)
  const [mapPage, setMapPage] = useState(0)
  const ordered = [...d.clients].sort(
    (a, b) => Number(b.present) - Number(a.present) || Number(b.detected) - Number(a.detected),
  )
  const pages = Math.ceil(d.clients.length / 6)
  const size = Math.ceil(d.clients.length / pages)
  const current = Math.min(mapPage, pages - 1)
  const visible = ordered.slice(current * size, (current + 1) * size)
  const list = useRef(),
    previous = useRef(d.clients.length)
  useEffect(() => {
    if (previous.current < d.clients.length) {
      const index = ordered.findIndex((c) => c.id === draft.members.at(-1))
      setMapPage(index > 0 ? Math.floor(index / size) : 0)
      list.current.scrollTop =
        index > 0
          ? Math.max(0, list.current.children[index].offsetTop - list.current.children[0].offsetTop)
          : 0
    }
    previous.current = d.clients.length
  }, [d.clients.length, pages])
  const chosen = (a) => draft.members.includes(a)
  const blocked = (a) => {
    const g = groupOf(d, a)
    return g && g.id !== draft.id ? g : null
  }
  const toggle = (a) =>
    change({ members: chosen(a) ? draft.members.filter((x) => x !== a) : [...draft.members, a] })
  const count = draft.members.length
  const connected = active && !dirty && !active.paused
  const detected = ordered.filter((c) => available(c) && !blocked(c.id))
  const allDetected = detected.length > 0 && detected.every((c) => chosen(c.id))
  const picked = d.clients.filter((c) => chosen(c.id))
  const missing = connected ? picked.filter((c) => c.active && !c.installed) : []
  const repairable = missing.filter(available)
  const quick =
    !draft.id &&
    !d.groups.length &&
    draft.scope === 'custom' &&
    !draft.history &&
    !draft.paused &&
    draft.live &&
    draft.inject &&
    count >= 2 &&
    picked.every((c) => available(c) && c.mode !== 'manual')
  const onlyMcp = count > 0 && picked.every((c) => c.mode === 'manual')
  const needsFolder = picked.filter((c) => c.projectOnly && (draft.inject || (draft.live && c.live)))
  const valid =
    count >= 2 &&
    draft.name.trim() &&
    (!needsFolder.length || draft.scope === 'custom') &&
    (draft.scope !== 'custom' || rootText(draft).trim())
  return (
    <>
      <div className="title">
        <div>
          <h1>Agent 互联</h1>
          <p>
            {active
              ? active.live &&
                active.inject &&
                !active.paused &&
                !dirty &&
                picked.filter((c) => c.canResume).length > 1
                ? '同一项目里，换一位成员新开会话，说「继续」即可接着讨论。'
                : '勾选需要互通的 Agent，在同一组内共享项目记忆。'
              : !detected.length
                ? '暂未检测到可加入的 Agent。安装后会自动发现，也可手动添加。'
                : detected.length === 1
                  ? '检测到 ' + detected[0].name + '，再添加一位成员即可建立互联。'
                  : '本机检测到 ' +
                    detected.length +
                    ' 个可选成员。' +
                    (count < 2
                      ? '选择至少两位，在同一项目共享记忆。'
                      : draft.scope === 'custom' && !rootText(draft).trim()
                        ? '请在「记忆共享」中添加项目目录。'
                        : '已选择 ' + count + ' 位成员。')}
          </p>
        </div>
        <div className="actions">
          <button disabled={busy} onClick={addClient}>
            <Plus />
            添加 Agent
          </button>
          {active && !dirty && (
            <button disabled={busy} onClick={pause}>
              {active.paused ? <Play /> : <Pause />}
              {active.paused ? '恢复' : '暂停'}
            </button>
          )}
          {dirty && (
            <button disabled={busy} onClick={() => select(active || blank(d))}>
              <RotateCcw />
              还原
            </button>
          )}
          {connected ? (
            <button className="primary" onClick={() => openDesk(active)}>
              进入协作台
              <ArrowRight />
            </button>
          ) : (
            <button className="primary" disabled={busy || !valid} onClick={() => confirmSave(quick)}>
              {active ? (dirty ? '保存更改' : '重新配置') : '一键互联'}
              <ArrowRight />
            </button>
          )}
        </div>
      </div>
      {quick && (
        <div className="connectionGuide">
          <span>
            点击后将备份并配置所选成员，仅同步指定目录内的新对话。记忆可能随提问发往模型服务。
            {picked.some((c) => c.usesRoots) && '部分配置会写入项目目录，请勿提交本机路径。'}
          </span>
          <button className="plain link" disabled={busy || !valid} onClick={() => confirmSave()}>
            查看配置
          </button>
        </div>
      )}
      {newcomers.length > 0 && (
        <div className="connectionNotice" role="status">
          <div>
            <b>新发现 {clientNames(newcomers)}</b>
            <p>勾选后可调整成员，保存后才会加入「{draft.name}」。</p>
          </div>
          <button className="plain link" disabled={busy} onClick={dismiss}>
            暂不加入
          </button>
          <button
            disabled={busy}
            onClick={() => change({ members: [...draft.members, ...newcomers.map((c) => c.id)] })}
          >
            勾选新成员
          </button>
        </div>
      )}
      {missing.length > 0 && (
        <div className="connectionNotice" role="status">
          <div>
            <b>{clientNames(missing)} 的互联配置需要检查</b>
            {repairable.length > 0 && <p>仅修复 {clientNames(repairable)} 的接入配置，保留组设置和对话。</p>}
            {repairable.length !== missing.length && <p>请在「连接检查」核对安装状态和异常配置。</p>}
          </div>
          {repairable.length > 0 && (
            <button disabled={busy} onClick={() => repair(repairable)}>
              一键修复
            </button>
          )}
        </div>
      )}
      <section className="panel diagram" inert={busy}>
        <FlowField running={motion && !draft.paused} />
        <div className="row">
          <div className="name">
            {renaming ? (
              <input
                autoFocus
                aria-label="组名"
                maxLength="48"
                value={draft.name}
                onChange={(e) => change({ name: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') rename(false)
                }}
                onBlur={() => rename(false)}
              />
            ) : (
              <button className="plain" title="修改组名" onClick={() => rename(true)}>
                {draft.name || '输入组名'}
                <Pencil />
              </button>
            )}
            <small className="chip">
              {!active || dirty ? '预览' : active.paused ? '已暂停' : missing.length ? '需检查' : '已配置'}
            </small>
          </div>
          <div className="mapTools">
            <small>
              {count} / {d.clients.length} 个成员
            </small>
            {pages > 1 && (
              <div className="mapNav">
                <button
                  className="icon"
                  aria-label="上一页成员"
                  disabled={!current}
                  onClick={() => setMapPage(current - 1)}
                >
                  <ChevronLeft />
                </button>
                <small>
                  {current + 1} / {pages}
                </small>
                <button
                  className="icon"
                  aria-label="下一页成员"
                  disabled={current + 1 === pages}
                  onClick={() => setMapPage(current + 1)}
                >
                  <ChevronRight />
                </button>
              </div>
            )}
          </div>
        </div>
        <div className={'map ' + (draft.paused ? 'paused' : '')}>
          <Wires members={draft.members} clients={visible} />
          <div className="hub" key={draft.members.join()}>
            <Logo size={44} />
          </div>
          {visible.map(({ id, name }, i) => (
            <button
              key={id}
              title={name}
              className={'node pos' + i + ' ' + (chosen(id) ? 'selected' : '')}
              onClick={() => toggle(id)}
              aria-pressed={chosen(id)}
              disabled={!!blocked(id)}
            >
              <Logo id={id} size={23} />
              <span>{id === 'dsh' ? 'DSH' : name}</span>
              <i />
            </button>
          ))}
        </div>
      </section>
      <div className="panes" inert={busy}>
        <section className="panel">
          <div className="row">
            <h2>选择成员</h2>
            {detected.length > 0 && (
              <button
                className="plain link"
                onClick={() =>
                  change({
                    members: allDetected
                      ? draft.members.filter((id) => !detected.some((c) => c.id === id))
                      : [...new Set([...draft.members, ...detected.map((c) => c.id)])],
                  })
                }
              >
                {allDetected ? '取消已检测项' : '选中已检测项'}
              </button>
            )}
          </div>
          <div className="memberList" ref={list}>
            {ordered.map((c) => (
              <label key={c.id} className={'agent ' + (blocked(c.id) ? 'blocked' : '')}>
                <Logo id={c.id} size={30} />
                <span className="agentid">
                  <b>{c.name}</b>
                  <small>
                    {blocked(c.id)
                      ? '所属组 · ' + blocked(c.id).name
                      : c.invalid
                        ? '配置异常 · 请检查'
                        : !groupOf(d, c.id) && c.detection === 'profile'
                          ? '仅发现配置 · 请确认已安装'
                          : !groupOf(d, c.id) && c.present
                            ? '已检测到 · ' + (detectionNames[c.detection] || '本机')
                            : status(c, groupOf(d, c.id))}
                  </small>
                </span>
                <span className="checkbox">
                  <input
                    type="checkbox"
                    disabled={!!blocked(c.id)}
                    checked={chosen(c.id)}
                    aria-label={c.name}
                    onChange={() => toggle(c.id)}
                  />
                  <span>
                    <Check />
                  </span>
                </span>
              </label>
            ))}
          </div>
          {picked.some((c) => !c.native) && (
            <small className="toolHint">
              MCP 检索取决于模型是否调用工具。JetBrains 和自定义成员需首次配置。
            </small>
          )}
        </section>
        <section className="panel">
          <div className="row">
            <h2>记忆共享</h2>
            <ShieldCheck />
          </div>
          <div className="scope">
            <b>共享范围</b>
            <select
              aria-label="共享范围"
              value={draft.scope}
              onChange={(e) => {
                const scope = e.target.value
                change(scope === 'global' ? { scope, inject: false } : { scope })
              }}
            >
              {Object.entries(scopes).map(([key, value]) => (
                <option key={key} value={key}>
                  {value}
                </option>
              ))}
            </select>
          </div>
          {!!needsFolder.length && draft.scope !== 'custom' && (
            <div className="notice">
              请为 {needsFolder.map((c) => c.name).join('、')} 选择工作目录。
              <button onClick={() => change({ scope: 'custom' })}>指定目录</button>
            </div>
          )}
          {draft.scope === 'custom' && (
            <div className="projectRoots">
              <textarea
                aria-label="指定目录"
                rows={Math.min(4, Math.max(1, draft.roots.length))}
                value={rootText(draft)}
                placeholder="项目文件夹路径，每行一个"
                onChange={(e) => change({ roots: e.target.value.split('\n').map(folderPath) })}
              />
              {d.picker && (
                <div className="rootPicker">
                  <FolderButton
                    key={JSON.stringify([draft.id, draft.roots])}
                    api={api}
                    label="添加目录"
                    onPick={(path) => change({ roots: [...new Set([...draft.roots.filter(Boolean), path])] })}
                  />
                </div>
              )}
            </div>
          )}
          {onlyMcp ? (
            <div className="toolOnly">
              <PlugZap />
              <b>通过 MCP 工具互联</b>
              <p>
                当前成员可以主动搜索、写入记忆和留言。保存后在「连接检查」打开各自的 MCP
                配置，按提示在客户端启用。
              </p>
            </div>
          ) : (
            Object.entries(titles).map(([key, [label, desc]]) => (
              <label className="option" key={key}>
                <span>
                  <b>{label}</b>
                  <small>
                    {key === 'history' && picked.some((c) => !c.history)
                      ? '仅导入支持历史读取的成员记录'
                      : key === 'inject' && draft.scope === 'global'
                        ? '开启后，其他项目的记忆也可能发往模型服务'
                        : key === 'live' && picked.some((c) => c.mode === 'hook')
                          ? '按成员能力同步提问或回复'
                          : desc}
                  </small>
                </span>
                <input
                  role="switch"
                  className="switch"
                  type="checkbox"
                  checked={draft[key]}
                  onChange={(e) => change({ [key]: e.target.checked })}
                />
              </label>
            ))
          )}
        </section>
      </div>
      <div className="footnote">
        <span>
          <Database />
          {count < 2
            ? '至少选择两个 Agent 才能互联。'
            : draft.scope === 'project'
              ? '同一项目按 Git 仓库根目录或工作目录匹配。'
              : draft.scope === 'global'
                ? '所选成员可跨项目读取共享记忆。'
                : '仅同步指定目录及其子目录。'}
        </span>
        {connected && (
          <button className="plain link" disabled={busy} onClick={() => confirmSave()}>
            重新配置
          </button>
        )}
        {active && (
          <button className="plain red" onClick={remove}>
            解除互联
          </button>
        )}
      </div>
    </>
  )
}

function Memory({ d, run, show, refresh, toast, filter, filterSet, query, search, go }) {
  const [result, set] = useState(),
    [revision, bump] = useState(0),
    [offset, offsetSet] = useState(0),
    [error, fail] = useState('')
  const [note, edit] = useState(false)
  const sources = {
    desk: '协作台',
    hook: '自动同步',
    history: '历史记录',
    manual: '手动添加',
    mcp: 'MCP',
    auto: 'Claude 自动记忆',
  }
  useEffect(() => {
    offsetSet(0)
  }, [filter, query])
  useEffect(() => {
    let live = true
    const t = setTimeout(
      () =>
        api('list', { ...filter, query, offset, limit: 20 })
          .then((r) => {
            if (live) {
              set(r)
              fail('')
            }
          })
          .catch((e) => {
            if (live) fail(e.message)
          }),
      160,
    )
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [query, filter, d.total, offset, revision])
  const modify = async (action, p) => {
    await api(action, p)
    bump((n) => n + 1)
    await refresh()
  }
  const pin = (m) => run(() => modify('pin', { id: m.id, pinned: !m.pinned }))
  const forget = (m) =>
    show({
      title: '删除此条记忆？',
      body: '将从本机索引移除这条记忆，并避免从相同记录重复导入。不会修改原始对话。',
      confirm: '删除',
      danger: true,
      ok: () => modify('forget', { id: m.id }),
    })
  const members = d.clients.filter((c) => groupOf(d, c.id) && !groupOf(d, c.id).paused)
  return (
    <>
      <div className="title">
        <div>
          <h1>共享记忆</h1>
          <p>按项目、来源和内容检索。置顶的记忆会优先加载。</p>
        </div>
        <button
          className="primary"
          disabled={!members.length}
          onClick={() => edit({ agent: members[0].id, cwd: filter.dir || '', text: '' })}
        >
          <Plus />
          添加记忆
        </button>
      </div>
      <div className="tabs">
        {[
          ['全部记忆', false],
          ['已置顶', true],
        ].map(([name, pinned]) => (
          <button
            key={name}
            className={!!filter.pinned === pinned ? 'active' : ''}
            onClick={() => filterSet({ ...filter, pinned })}
          >
            {name}
          </button>
        ))}
      </div>
      <div className="filters">
        <input
          id="search"
          value={query}
          placeholder="搜索内容或项目路径"
          aria-label="搜索内容"
          onChange={(e) => search(e.target.value)}
        />
        <select
          aria-label="来源"
          value={filter.agent || ''}
          onChange={(e) => filterSet({ ...filter, agent: e.target.value })}
        >
          <option value="">全部来源</option>
          {d.clients.map((c) => (
            <option value={c.id} key={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <select
          aria-label="项目"
          value={filter.dir || ''}
          onChange={(e) => filterSet({ ...filter, dir: e.target.value })}
        >
          <option value="">全部项目</option>
          {[...new Set(d.projects.map((p) => p.project))].map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
        <small>{result ? result.total + ' 条记忆' : '读取中…'}</small>
      </div>
      {error && <div className="notice bad">{error}</div>}
      {result?.items.map((m) => (
        <article key={m.id}>
          <Logo id={m.agent} size={24} />
          <div>
            <b>{d.clients.find((c) => c.id === m.agent)?.name || m.agent}</b>{' '}
            <small>
              {' '}
              · {m.role === 'user' ? '用户' : m.role === 'note' ? '笔记' : '助手'} · {sources[m.source]} ·{' '}
              {time(m.at)}
            </small>
            <p className="clamp">{m.role === 'assistant' ? summary(m.body) : m.body}</p>
            <button
              className="plain link"
              onClick={() =>
                show({
                  title: '记忆详情',
                  body: (
                    <>
                      <small>{m.project}</small>
                      {m.role === 'assistant' ? (
                        <Reply text={m.body} api={api} id={m.id} />
                      ) : (
                        <p className="pre">{m.body}</p>
                      )}
                    </>
                  ),
                })
              }
            >
              <Folder />
              {m.project}
              <ChevronRight />
            </button>
          </div>
          <div className="actions">
            <button
              className={'icon ' + (m.pinned ? 'ink' : '')}
              title={m.pinned ? '取消置顶' : '置顶'}
              onClick={() => pin(m)}
            >
              <Pin />
            </button>
            <button className="icon" title="删除记忆" onClick={() => forget(m)}>
              <Trash2 />
            </button>
          </div>
        </article>
      ))}
      {result && !result.items.length && (
        <div className="empty">
          <Layers />
          <b>{d.total ? '未找到匹配记忆' : '暂无共享记忆'}</b>
          {d.groups.length ? (
            <span>检查搜索范围或从已配置的客户端开始工作。</span>
          ) : (
            <button onClick={() => go('network')}>选择互联成员</button>
          )}
        </div>
      )}
      {result && (offset || result.total > 20) ? (
        <div className="row">
          <button disabled={!offset} onClick={() => offsetSet(offset - 20)}>
            上一页
          </button>
          <button disabled={offset + 20 >= result.total} onClick={() => offsetSet(offset + 20)}>
            下一页
          </button>
        </div>
      ) : null}
      {note && (
        <Dialog
          title="添加记忆"
          close={() => edit(false)}
          foot={
            <button
              className="primary"
              disabled={!note.cwd.trim() || !note.text.trim()}
              onClick={() =>
                run(async () => {
                  edit(false)
                  await modify('note', note)
                  toast('已添加到所选成员的共享记录')
                })
              }
            >
              保存记忆
            </button>
          }
        >
          <label>
            代表此成员共享
            <select value={note.agent} onChange={(e) => edit({ ...note, agent: e.target.value })}>
              {members.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            项目路径
            <input
              list="paths"
              value={note.cwd}
              placeholder="输入绝对路径"
              onChange={(e) => edit({ ...note, cwd: e.target.value })}
            />
          </label>
          <label>
            记忆内容
            <textarea
              maxLength={4000}
              value={note.text}
              onChange={(e) => edit({ ...note, text: e.target.value })}
            />
          </label>
        </Dialog>
      )}
      <Paths d={d} />
    </>
  )
}
function Paths({ d }) {
  return (
    <datalist id="paths">
      {[...new Set([...d.projects.map((p) => p.project), ...d.groups.flatMap((g) => g.roots)])].map((dir) => (
        <option key={dir} value={dir} />
      ))}
    </datalist>
  )
}
function Health({ d, run, show, refresh, removeClient }) {
  const [path, set] = useState('')
  const preview = (c) =>
    run(async () => {
      const r = await api('preview', { agent: c.id, cwd: path })
      show({
        title: c.name + ' · 下次启动预览',
        body: r.text ? (
          <ContextView text={r.text} clients={d.clients} />
        ) : (
          <p>没有可加载的记忆。请检查工作目录、互联组、自动加载开关，以及其他成员是否已有记录。</p>
        ),
      })
    })
  const mcp = (c) =>
    show({ title: c.name + ' · MCP 配置', body: <McpGuide api={api} client={c} initial={path.trim()} /> })
  const bind = () =>
    show({ title: '绑定 Cursor 历史目录', body: <CursorBindings api={api} refresh={refresh} /> })
  return (
    <>
      <div className="title">
        <div>
          <h1>连接检查</h1>
          <p>配置后请在客户端完成授权，打开新会话确认收到回调。</p>
        </div>
      </div>
      <div className="panel check">
        <label>
          模拟新会话的工作目录
          <input
            list="paths"
            placeholder="选择已有项目，或输入本机绝对路径"
            value={path}
            onChange={(e) => set(folderPath(e.target.value))}
          />
          {d.picker && (
            <div className="rootPicker">
              <FolderButton key={path} api={api} onPick={set} />
            </div>
          )}
        </label>
        <Paths d={d} />
        <small>预览只读取本机索引。回调表明钩子运行过，记忆来源显示它实际返回给客户端的资料。</small>
      </div>
      {d.clients.map((c) => {
        const g = groupOf(d, c.id)
        return (
          <section key={c.id} className="health">
            <div className="healthname">
              <Logo id={c.id} />
              <h2>{c.name}</h2>
              <small
                className={'chip ' + (c.contact && (c.installed || !c.native) && !g?.paused ? 'good' : '')}
              >
                {status(c, g)}
              </small>
            </div>
            <div>
              <b>
                {g?.name || '未加入互联组'} · {c.count} 条记忆
              </b>
              <small>
                {c.contact ? '最近回调 ' + c.contact.evt + ' · ' + time(c.contact.at) : '未收到回调'}
              </small>
              <div className="abilities">
                <small>{c.method}</small>
                {c.history && <small>历史导入</small>}
                {c.live && (
                  <small>
                    {['copilot', 'codebuddy', 'devin', 'kiro', 'openhands'].includes(c.id)
                      ? '同步提问'
                      : '同步对话'}
                  </small>
                )}
                {!c.recall && c.delivered && <small>上次返回上下文 · {time(c.delivered)}</small>}
              </div>
              {g && c.recall?.sources?.length > 0 && (
                <div className="recall">
                  <b>
                    上次返回给 {c.name} · {time(c.recall.at)}
                  </b>
                  <small>记忆来源　{sourceNames(c.recall.sources, d.clients)}</small>
                  <small>项目　{c.recall.project}</small>
                </div>
              )}
              {c.path && <code className="pre">{c.path}</code>}
              {(g || c.installed || c.invalid || !c.native) && <p>{c.notice}</p>}
              <div className="actions">
                {c.native && (
                  <button disabled={!g || !path || g.paused || !g.inject} onClick={() => preview(c)}>
                    预览上下文
                  </button>
                )}
                {c.id === 'cursor' && g?.history && !g.paused && <button onClick={bind}>绑定历史目录</button>}
                <button onClick={() => mcp(c)}>MCP 配置</button>
                {c.removable && !g && !c.installed && (
                  <button onClick={() => removeClient(c)}>移除成员</button>
                )}
                {!g && c.installed && (
                  <button
                    onClick={() =>
                      run(async () => {
                        await api('cleanup', { agent: c.id })
                        await refresh()
                      })
                    }
                  >
                    移除残留配置
                  </button>
                )}
              </div>
            </div>
          </section>
        )
      })}
      <p>
        最近扫描 · {time(d.sync.last)}　新增 {d.sync.count} 条
      </p>
      {d.sync.issues.map((s, i) => (
        <div className="notice" key={i}>
          {s}
        </div>
      ))}
    </>
  )
}
function Help({ d }) {
  return (
    <>
      <div className="title">
        <div>
          <h1>使用指南</h1>
          <p>本机数据目录　{d.data}</p>
        </div>
      </div>
      {[
        [
          '第一次连接',
          '首次启动会勾选本机检测到的已安装成员。核对成员并选择项目文件夹，点「一键互联」。可先点「查看配置」预览改动。新组默认在指定目录内持续同步并自动加载上下文，历史导入默认关闭。选择「同一项目」会索引所有可识别项目。',
        ],
        [
          '新增和修复成员',
          '新安装的 Agent 会自动出现在「Agent 互联」。点「勾选新成员」，核对后保存。只发现配置文件时请手动确认安装。已有成员的配置缺失时，可按提示点「一键修复」，重启客户端并完成必要授权。',
        ],
        [
          '跨 Agent 接续',
          '完成一轮讨论后，在同一项目用另一位支持自动加载的成员新开会话，说「继续」。CoAgent 会提供相关对话摘录，长对话可能截断。打开「连接检查」核对最近回调、记忆来源和项目。',
        ],
        [
          '指定接续哪段对话',
          '在协作台选好项目和接收成员，勾选「本次附带同组记忆」，从「接续会话」选择一段对话。可以预览后提问，也可以点「下次在原客户端接续」。后者仅对同项目的下一次新会话生效，24 小时后过期，使用前可取消。',
        ],
        [
          '添加其他 Agent',
          '点击「添加 Agent」选择客户端，保存后会自动安装会话钩子或插件。OpenHands 和 Kiro IDE 请指定项目根目录。Zed、goose 会自动配置 MCP 并提示首轮检索，JetBrains 和自定义成员仍需首次手动配置。移除时先从组内取消勾选并保存，再到「连接检查」移除成员。',
        ],
        [
          '在协作台提问',
          '选好项目，输入 @ 查看本组成员。直接回复会启动指定成员的本机命令行，转交则等待原客户端领取，最多一小时。需要接续上轮讨论时，勾选「本次附带同组记忆」或引用回答。开启「持续同步」后，问答将写入共享记忆。',
        ],
        [
          '怎样查看回答中的文件？',
          '点文件名预览，右上角可以另开窗口或下载。PDF 支持翻页和缩放，Office 文档提供文字或表格预览。文件需要保留在原项目内。清空临时记录以后，可从「已同步问答」查看已保存的回答。',
        ],
        [
          '验证自动交接',
          '在 Codex 的 /hooks 或设置中核对并信任 CoAgent 钩子。在空项目里给 Codex 一个测试代号，要求不要写文件。在同一项目新开 Claude Code 会话，问刚才的代号。反过来也可以测试。',
        ],
        [
          '记忆与隐私',
          '共享记忆、留言和转交任务的正文在本机加密。项目路径、来源、时间及原客户端记录不在保护范围内。开启自动加载、手动附带记忆或引用时，相关内容可能发往模型服务。',
        ],
        [
          '同步方式',
          '服务运行时约每 45 秒检查历史变化。Codex 与 Claude Code 的正常提问和最终回复还会通过钩子直接记入本机。关闭托盘服务后钩子仍可运行。暂停会阻止新读取与写入，恢复后可回填期间的历史。',
        ],
        [
          '分组与退出',
          '一个 Agent 只能加入一个组。使用侧栏加号建立另一组。解除互联会删除本组索引并移除对应钩子，不会撤回已送达的上下文。卸载前解除所有组并关闭开机启动。',
        ],
        [
          '兼容与排查',
          'Antigravity 需使用支持钩子的版本。DSH 需启用对应 profile 的钩子插件。缺少项目路径、加密历史或平台版本变化时可能无法导入。更改安装路径后请在每组点击「重新配置」。',
        ],
      ].map(([title, desc]) => (
        <section className="health" key={title}>
          <h2>{title}</h2>
          <p>{desc}</p>
        </section>
      ))}
    </>
  )
}
createRoot(document.getElementById('root')).render(previewId ? <FileWindow channel={previewId} /> : <App />)
