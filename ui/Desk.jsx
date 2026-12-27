import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowUp,
  ChevronDown,
  ArrowRight,
  FolderOpen,
  Copy,
  Square,
  ShieldCheck,
  X,
  RotateCcw,
  CornerDownRight,
} from 'lucide-react'
import './desk.css'
import ContextView, { sourceNames } from './ContextView'
import { summary } from './Markdown'
import { Reply } from './FileView'

import { mention, matching } from './mentions.mjs'
const examples = ['梳理这个项目目前的进度和下一步', '复核最近的改动，指出需要补测的地方']

// Retry only transient failures of read-only checks, never a task submission.
// Leaving the desk or changing projects invalidates both the timer and the result.
function checkWithRetry(read, success, failure, delay = 0) {
  const controller = new AbortController()
  const { signal } = controller
  let backoff = 2000
  let timer
  const check = async () => {
    try {
      const result = await read(signal)
      if (!signal.aborted) success(result)
    } catch (e) {
      if (signal.aborted) return
      failure(e)
      if (e.retryable) {
        timer = setTimeout(check, backoff)
        backoff = Math.min(20000, backoff * 2)
      }
    }
  }
  if (delay) timer = setTimeout(check, delay)
  else void check()
  return () => {
    controller.abort()
    clearTimeout(timer)
  }
}

export function FolderButton({ api, onPick, label = '选择文件夹', disabled = false }) {
  const [pending, setPending] = useState(false)
  const [error, fail] = useState('')
  const request = useRef(null)
  const pick = useRef(onPick)
  useLayoutEffect(() => {
    pick.current = onPick
  })
  useLayoutEffect(() => () => request.current?.abort(), [])
  const choose = async () => {
    if (request.current) {
      request.current.abort()
      request.current = null
      setPending(false)
      return
    }
    const controller = new AbortController()
    request.current = controller
    setPending(true)
    fail('')
    try {
      const { path } = await api('chooseFolder', {}, controller.signal)
      if (!controller.signal.aborted && path) pick.current(path)
    } catch (e) {
      if (!controller.signal.aborted) fail(e.message)
    } finally {
      if (!controller.signal.aborted) {
        request.current = null
        setPending(false)
      }
    }
  }
  return (
    <>
      <button type="button" className="folderPick" onClick={choose} disabled={disabled}>
        {pending ? <X /> : <FolderOpen />}
        {pending ? '取消选择' : label}
      </button>
      {pending && <small role="status">若未弹出窗口，可取消选择后直接粘贴目录。</small>}
      {error && <small role="alert">{error}</small>}
    </>
  )
}

const withoutMemory = { memory: false, resume: undefined }
const empty = () => ({ question: '', replyTo: '', ...withoutMemory })
const draftKey = (gid, path) => JSON.stringify([gid, path.trim()])
const queued = (job) => job.state === 'queued' || job.state === 'delivered'
const mainFolder = (g) => (g?.roots.length === 1 ? g.roots[0] : '')
// Windows Explorer's “Copy as path” includes a pair of quotes.
export const folderPath = (value) => value.replace(/^\s*"([^"]+)"\s*$/, '$1')
const promptOnly = new Set(['copilot', 'kiro', 'codebuddy', 'devin', 'openhands'])
const channelName = (available) => (available ? '直接回复' : '客户端转交')
const directHint = {
  ...Object.fromEntries(
    ['gemini', 'kimi', 'amp', 'kiro', 'codebuddy'].map((id) => [
      id,
      '通过本机命令行在独立目录回答，请在提问中提供必要资料。',
    ]),
  ),
  qwen: 'Qwen 仅依据问题和附带资料作答。',
  antigravity: '通过本机 agy 在后台回答，只使用问题和附带资料。',
  dsh: '通过本机 DeepSeek Harness 在后台回答，可只读查阅项目。',
}

function SyncedAnswers({ api, gid, cwd, members }) {
  const [data, setData] = useState()
  const [pages, setPages] = useState([undefined])
  const [error, fail] = useState('')
  useEffect(() => {
    let live = true
    setData(null)
    api('deskHistory', { gid, cwd, before: pages.at(-1) })
      .then((d) => {
        if (live) setData(d)
      })
      .catch((e) => {
        if (live) fail(e.message)
      })
    return () => {
      live = false
    }
  }, [pages])
  if (error) return <p role="alert">{error}</p>
  if (!data) return <small>读取中…</small>
  return (
    <>
      <small>{data.project}</small>
      {!data.items.length && <p>还没有已同步的问答。开启「持续同步」后，完成的问答会保留在共享记忆里。</p>}
      {data.items.map((item, index) => (
        <details key={item.id} className="syncedAnswer" open={index === 0}>
          <summary>
            {members.find((c) => c.id === item.agent)?.name || item.agent}
            <small> · {new Date(item.at).toLocaleString('zh-CN', { hour12: false })}</small>
            <div>{item.question || '提问未保留'}</div>
          </summary>
          <Reply text={item.answer} id={item.id} api={api} />
        </details>
      ))}
      {(data.next || pages.length > 1) && (
        <div className="row">
          <button disabled={pages.length === 1} onClick={() => setPages(pages.slice(0, -1))}>
            上一页
          </button>
          <button disabled={!data.next} onClick={() => setPages([...pages, data.next])}>
            下一页
          </button>
        </div>
      )}
    </>
  )
}

// Remount on recipient or project changes. A late response must never
// offer a session from the preceding project to the new recipient.
function Sessions({ api, client, cwd, members, native, memory, resume, change, locked, revision, toast }) {
  const [data, setData] = useState(null)
  const [error, fail] = useState('')
  const [saving, save] = useState(false)
  const [update, reload] = useState(0)
  const agent = client.id
  useEffect(() => {
    if (!memory && !native) return
    let live = true
    fail('')
    api('deskSessions', { agent, cwd, includeItems: memory })
      .then((list) => {
        if (live) setData(list)
      })
      .catch((e) => {
        if (live) fail(e.message)
      })
    return () => {
      live = false
    }
  }, [agent, cwd, memory, native, client.recall?.at, revision, update])
  const pending = data?.pending
  const session = data?.items.find((s) => s.id === resume)
  function label(item) {
    const name = members.find((c) => c.id === item.agent)?.name || item.agent
    const date = new Date(item.at).toLocaleString('zh-CN', {
      month: 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
    return [name, date, summary(item.title || '未命名对话', 56)].join(' · ')
  }
  async function schedule(id) {
    save(true)
    fail('')
    try {
      const result = await api('resumeNext', { agent, cwd, resume: id })
      setData((old) => ({ ...old, pending: result.pending }))
      reload((n) => n + 1)
      toast(id ? '已为 ' + client.name + ' 指定下次接续的对话' : '已取消指定接续')
    } catch (e) {
      fail(e.message)
    } finally {
      save(false)
    }
  }
  if (!memory && !pending && !error) return null
  return (
    <div className="resumeTools">
      {memory && (
        <label>
          接续会话
          <select
            aria-label="接续会话"
            value={resume || ''}
            disabled={locked || saving || !data}
            onChange={(e) => change({ resume: Number(e.target.value) || undefined })}
          >
            <option value="">自动匹配 · 最近讨论与相关记忆</option>
            {resume && !session && (
              <option value={resume} disabled>
                请重新选择会话
              </option>
            )}
            {data?.items.map((s) => (
              <option key={s.id} value={s.id}>
                {label(s)}
              </option>
            ))}
          </select>
        </label>
      )}
      {native && memory && session && session.agent !== agent && pending?.id !== resume && (
        <div>
          <button className="plain link" disabled={saving || locked} onClick={() => schedule(resume)}>
            下次在原客户端接续
          </button>
          <small>仅限 {client.name} 在本项目的下一次新会话，24 小时内有效。摘录可能发往模型服务。</small>
        </div>
      )}
      {pending && (
        <div role="status">
          <small>
            已为 {client.name} 指定下次接续 · {label(pending)}（24 小时内有效）
          </small>
          <button className="plain link" disabled={saving} onClick={() => schedule(null)}>
            取消指定
          </button>
        </div>
      )}
      {error && <small role="alert">{error}</small>}
    </div>
  )
}

export function Desk({ d, api, go, toast, Logo, session, refresh, show, choose }) {
  const cache = session.current
  const initial = d.groups.find((g) => g.id === cache.group) || d.groups.find((g) => !g.paused) || d.groups[0]
  const [group, setGroup] = useState(initial?.id)
  const g = d.groups.find((item) => item.id === group)
  const members = (g?.members || []).map((id) => d.clients.find((c) => c.id === id)).filter(Boolean)
  const [cwd, setCwd] = useState(() => cache.locations.get(group) ?? mainFolder(g))
  const [form, update] = useState(() => cache.drafts.get(draftKey(group, cwd)) || empty())
  const [agent, setAgent] = useState(() => {
    const target = form.agent || cache.agent
    return initial?.members.includes(target) ? target : initial?.members[0]
  })
  const client = members.find((c) => c.id === agent)
  const { question, memory, replyTo, resume } = form
  const [info, setInfo] = useState(null)
  const [statusError, setStatusError] = useState(null)
  const [jobs, setJobs] = useState([])
  const [raw, setRaw] = useState('')
  const [preview, setPreview] = useState(null)
  const [error, fail] = useState('')
  const [issue, setIssue] = useState(null)
  const [pollError, setPollError] = useState('')
  const [checking, setChecking] = useState(false)
  const [post, setPost] = useState(() => cache.posting)
  const pending = checking || !!post
  const [revision, bump] = useState(0)
  const [pick, setPick] = useState(false)
  const [index, highlight] = useState(0)
  const questionRef = useRef()
  const folderRef = useRef()
  const serial = useRef(0)
  const applied = useRef(0)
  const submission = useRef(null)
  const composing = useRef(false)
  const active = jobs.find((j) => j.state === 'running')
  const locked = pending || !!active
  const quoted = jobs.find((j) => j.id === replyTo)
  const ready = g && !g.paused && !!client
  const available = info?.available[agent]
  const direct = !!available && form.forward !== agent
  const paths = [
    ...new Set([
      ...(g?.roots || []),
      ...jobs
        .filter((j) => j.gid === group)
        .reverse()
        .map((j) => j.cwd),
      ...d.projects.filter((p) => p.gid === group).map((p) => p.project),
    ]),
  ]
  const location = JSON.stringify([agent, cwd, group, g?.updated, g?.paused])
  const key = JSON.stringify([location, replyTo, memory, resume, memory && question])
  const project = preview?.location === location ? preview.project : null
  const current = preview?.key === key ? preview : null
  const thread = jobs.filter((j) => j.gid === group && project === j.project)
  const waiting = thread.some((j) => queued(j) && j.agent === agent)
  const token = mention(question, members)
  const candidates = token && !token.error ? matching(members, token.fragment) : members
  const menu = !!(pick || (token && !token.error)) && !locked
  const valid =
    ready && info && cwd.trim() && !issue && !locked && !token && question.trim() && (direct || !waiting)
  const previewInput = { agent, cwd: cwd.trim(), replyTo, memory, resume, question }
  const focus = () => requestAnimationFrame(() => questionRef.current?.focus())
  const change = (patch) => update((old) => ({ ...old, ...patch }))
  const poll = async () => {
    const n = ++serial.current
    try {
      const r = await api('deskList')
      if (n > applied.current) {
        applied.current = n
        setJobs(r.jobs)
        setPollError('')
      }
    } catch (e) {
      if (n > applied.current) setPollError(e.message)
    }
  }
  const frequent = !!(active || d.running || jobs.some(queued) || pollError)
  const activity = jobs.map((j) => j.id + j.state).join(',')
  const roster = JSON.stringify(d.groups.map((item) => item.members))
  useEffect(() => {
    cache.group = group
    cache.agent = agent
    cache.locations.set(group, cwd)
    const k = draftKey(group, form.unbound ? '' : cwd)
    // Consent to include memory only applies to this send and recipient.
    if (question || replyTo || form.forward) cache.drafts.set(k, { ...form, agent, ...withoutMemory })
    else cache.drafts.delete(k)
  }, [group, cwd, agent, form])
  useLayoutEffect(
    () => () => {
      submission.current = null
    },
    [key],
  )
  useEffect(() => {
    setStatusError(null)
    setInfo(null)
    const stopCheck = checkWithRetry(
      (signal) => api('deskStatus', {}, signal),
      (s) => {
        setStatusError(null)
        setInfo(s)
      },
      setStatusError,
    )
    void poll()
    return () => {
      stopCheck()
      applied.current = serial.current
    }
  }, [revision, roster])
  useEffect(() => {
    let live = true
    let t
    const schedule = () => {
      if (live) t = setTimeout(() => poll().then(schedule), frequent ? 950 : 20000)
    }
    schedule()
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [frequent])
  useEffect(() => {
    if (jobs.length && !active) refresh().catch(() => {})
  }, [activity])
  useEffect(() => {
    setIssue(null)
    if (!cwd.trim() || !ready || pending) return
    return checkWithRetry(
      (signal) => api('deskPreview', previewInput, signal),
      (p) => {
        setIssue(null)
        setPreview({ ...p, key, location })
      },
      (e) => {
        setPreview((old) => (old?.location === location ? { location, project: old.project } : null))
        setIssue(e)
      },
      180,
    )
  }, [key, revision, activity, d.total, pending])
  // Navigation can interrupt a preview, but cannot retract a submitted task.
  // A remounted desk observes the same acknowledgement instead of posting twice.
  useEffect(() => {
    if (!post) return
    let live = true
    post.result.then(async (message) => {
      if (!live) return
      if (message) {
        fail(message)
        bump((v) => v + 1)
      } else {
        if (post.draft === draftKey(group, cwd)) update({ ...empty(), forward: form.forward })
        await poll()
      }
      if (live) setPost(null)
    })
    return () => {
      live = false
    }
  }, [post])
  useEffect(() => {
    if (menu) document.getElementById('recipient-' + index)?.scrollIntoView({ block: 'nearest' })
  }, [menu, index])
  function switchProject(next, path, typing = false) {
    const id = next.id
    let draft = cache.drafts.get(draftKey(id, path))
    // Carry an unassigned question through the first folder choice (including
    // partial typed paths). Never move a project's drafts or memory consent.
    if (!draft && group === id && path.trim() && question && (!cwd.trim() || form.unbound)) {
      draft = { ...empty(), question, agent, forward: form.forward, unbound: typing }
      if (!typing) cache.drafts.delete(draftKey(id, ''))
    }
    const target = draft?.agent || (next.members.includes(agent) ? agent : next.members[0])
    const reset = next.members.includes(target) ? target : next.members[0]
    setGroup(id)
    setAgent(reset)
    setCwd(path)
    update(draft || empty())
    fail('')
    setPick(false)
    highlight(0)
  }
  function selectRecipient(id) {
    setAgent(id)
    if (id !== agent) change(withoutMemory)
    if (token && !token.error) change({ question: token.body })
    setPick(false)
    highlight(0)
    fail('')
    focus()
  }
  function typeQuestion(value, composing = false) {
    const typed = mention(value, members)
    if (!composing && typed?.complete && typed.id) {
      setAgent(typed.id)
      change({ question: typed.body, ...(typed.id === agent ? {} : withoutMemory) })
    } else change({ question: value })
    setPick(false)
    highlight(0)
    fail('')
  }
  async function send() {
    if (submission.current || cache.posting || locked || !ready || !question.trim() || token) return
    if (!cwd.trim()) {
      folderRef.current?.focus()
      return
    }
    if (!info && !statusError) {
      toast('正在检查本机客户端，检测完成后请再按 Enter 发送。')
      return
    }
    if (!valid) return
    const attempt = {}
    submission.current = attempt
    setChecking(true)
    fail('')
    try {
      // Enter can arrive during the preview debounce. Validate that exact
      // request now, abandoning it on navigation or any recipient/key change.
      const checked = current || (await api('deskPreview', previewInput))
      if (submission.current !== attempt) return
      if (!current) setPreview({ ...checked, key, location })
      const draft = draftKey(group, cwd)
      const result = api('deskStart', {
        agent,
        channel: direct ? 'direct' : 'inbox',
        cwd: cwd.trim(),
        path: checked.cwd,
        gid: group,
        context: checked.context,
        memory,
        resume,
        replyTo,
        question,
      })
        .then(() => {
          cache.drafts.delete(draft)
          if (!direct) toast('已转交给 ' + client.name + '，等待客户端接收')
        })
        .catch((e) => e.message || '未收到发送确认，请先查看任务记录。')
        .finally(() => delete cache.posting)
      cache.posting = { draft, result }
      setPost(cache.posting)
    } catch (e) {
      fail(e.message)
      bump((v) => v + 1)
    } finally {
      if (submission.current === attempt) submission.current = null
      setChecking(false)
    }
  }
  const stop = async (job) => {
    try {
      await api('deskStop', { id: job.id })
      await poll()
    } catch (e) {
      fail(e.message)
    }
  }
  const clear = () =>
    show({
      title: '清空此项目的协作记录？',
      body: '仅清除此项目的临时对话，并取消其中待回复的转交。已同步的共享记忆仍会保留。',
      confirm: '清空记录',
      ok: async () => {
        await api('deskClear', { gid: group, project })
        change({ replyTo: '' })
        await poll()
      },
    })
  const prepareDraft = (job, target, retry = false) => {
    const next = retry
      ? {
          question: job.question,
          replyTo: job.replyTo,
          memory: false,
          forward: job.channel === 'inbox' ? target : '',
        }
      : {
          question: target === job.agent ? '' : '请独立复核这份回答，说明哪些结论有依据、哪些还需要验证。',
          replyTo: job.id,
          memory: false,
        }
    const apply = () => {
      setAgent(target)
      setCwd(job.cwd)
      update(next)
      setPick(false)
      fail('')
      focus()
    }
    if (question.trim() || replyTo)
      show({
        title: '替换当前草稿？',
        body: '将替换还没有发送的内容。你可以先取消并保留原稿。',
        confirm: '替换草稿',
        ok: apply,
      })
    else apply()
  }
  if (!g || !client)
    return (
      <div className="desk">
        <div className="title">
          <div>
            <h1>协作台</h1>
            <p>先选择要一起工作的 Agent，并保存互联组。</p>
          </div>
        </div>
        <button className="primary" onClick={() => go('network')}>
          去选择互联成员
          <ArrowRight />
        </button>
      </div>
    )
  const mcpOnly = !g.inject || !client.native || promptOnly.has(agent) || !client.installed
  return (
    <div className="desk">
      <div className="title">
        <div>
          <h1>协作台</h1>
          <p>同一项目共享讨论，输入 @ 指定一位成员回答。</p>
        </div>
        <div className="actions">
          {current && ready && (
            <button
              className="plain"
              onClick={() =>
                show({
                  title: '本项目已同步问答',
                  body: <SyncedAnswers api={api} gid={group} cwd={current.cwd} members={members} />,
                })
              }
            >
              已同步问答
            </button>
          )}
          {!!thread.length && (
            <button className="plain" disabled={locked} onClick={clear}>
              清空记录
            </button>
          )}
        </div>
      </div>
      <div className="deskTools">
        <select
          aria-label="协作互联组"
          value={group}
          disabled={locked}
          onChange={(e) => {
            const next = d.groups.find((x) => x.id === e.target.value)
            switchProject(next, cache.locations.get(next.id) ?? mainFolder(next))
          }}
        >
          {d.groups.map((x) => (
            <option value={x.id} key={x.id}>
              {x.name}
              {x.paused ? ' · 已暂停' : ''}
            </option>
          ))}
        </select>
        <div className="folderRow">
          <input
            ref={folderRef}
            list="desk-projects"
            aria-label="协作项目目录"
            value={cwd}
            disabled={locked}
            onChange={(e) => switchProject(g, folderPath(e.target.value), true)}
            onBlur={() => {
              // An intermediate path such as D:\ may already be valid while typing.
              if (form.unbound && cwd.trim()) {
                cache.drafts.delete(draftKey(group, ''))
                change({ unbound: false })
              }
            }}
            placeholder="选择项目或输入本机目录"
          />
          <datalist id="desk-projects">
            {paths.map((p) => (
              <option key={p} value={p} />
            ))}
          </datalist>
          {d.picker && (
            <FolderButton
              key={JSON.stringify([group, cwd, locked])}
              api={api}
              disabled={locked}
              onPick={(path) => switchProject(g, path)}
            />
          )}
        </div>
      </div>
      {!cwd.trim() && paths.length > 0 && (
        <div className="recents">
          <small>最近项目</small>
          {paths.slice(0, 4).map((p) => (
            <button
              key={p}
              className="plain link"
              disabled={locked}
              title={p}
              onClick={() => switchProject(g, p)}
            >
              {p.split(/[\\/]/).filter(Boolean).pop()}
            </button>
          ))}
        </div>
      )}
      {g.paused && (
        <div className="notice">
          当前互联组已暂停。
          <button onClick={() => choose(g)}>
            查看互联设置
            <ArrowRight />
          </button>
        </div>
      )}
      <div className="deskMeta">
        <span>
          <ShieldCheck />
          {members.length} 位成员 · {g.live ? '完成后共享问答' : '持续同步已关闭'}
        </span>
        <button className="plain link" onClick={() => choose(g)}>
          管理互联
        </button>
      </div>
      <section className="compose">
        <div className="recipientRow">
          <button
            className="plain recipient"
            aria-label={'选择回复成员，当前 ' + client.name}
            aria-expanded={menu}
            disabled={locked}
            onClick={() => {
              setPick(!pick)
              highlight(0)
              focus()
            }}
          >
            <Logo id={agent} size={22} />@{client.name}
            <ChevronDown />
          </button>
          {available ? (
            <select
              aria-label="回复方式"
              disabled={locked}
              value={direct ? 'direct' : 'inbox'}
              onChange={(e) => change({ forward: e.target.value === 'inbox' ? agent : '', ...withoutMemory })}
            >
              <option value="direct">直接回复</option>
              <option value="inbox">客户端转交</option>
            </select>
          ) : (
            <small role="status">
              {info ? channelName(false) : statusError?.message || '正在检查本机客户端…'}
              {statusError?.retryable && <span> 正在自动重试。</span>}
            </small>
          )}
          {!available && (info || statusError) && (
            <button
              className="plain link"
              onClick={() => {
                fail('')
                bump((v) => v + 1)
              }}
            >
              重新检测
            </button>
          )}
        </div>
        {menu && (
          <div className="recipients" id="recipient-list" role="listbox" aria-label="指定回复成员">
            {candidates.map((c, i) => (
              <button
                type="button"
                role="option"
                aria-label={c.name}
                aria-selected={index === i}
                className="plain"
                id={'recipient-' + i}
                key={c.id}
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => selectRecipient(c.id)}
              >
                <Logo id={c.id} size={21} />
                <span>{c.name}</span>
                <small>{channelName(info?.available[c.id])}</small>
              </button>
            ))}
            {!candidates.length && <small>该成员不在本组，请修改 @ 后的名称。</small>}
          </div>
        )}
        {replyTo && (
          <div className="cite">
            <CornerDownRight />
            引用 {members.find((c) => c.id === quoted?.agent)?.name || '先前'} 的回答
            <span>{quoted && summary(quoted.answer, 76)}</span>
            <button className="icon" aria-label="取消引用" onClick={() => change({ replyTo: '' })}>
              <X />
            </button>
          </div>
        )}
        {quoted && (quoted.question.length > 2000 || quoted.answer.length > 8000) && (
          <small>引用仅保留前 2,000 字提问和前 8,000 字回答，可在下方预览。</small>
        )}
        <textarea
          ref={questionRef}
          aria-label="协作任务"
          placeholder={
            memory
              ? '输入「继续」接着讨论，或提一个新问题…'
              : '输入 @ 切换成员，或直接向 ' + client.name + ' 提问…'
          }
          value={question}
          maxLength={8000}
          disabled={locked || !ready}
          aria-autocomplete="list"
          aria-controls={menu ? 'recipient-list' : undefined}
          aria-activedescendant={menu && candidates[index] ? 'recipient-' + index : undefined}
          onChange={(e) => typeQuestion(e.target.value, composing.current || e.nativeEvent.isComposing)}
          onCompositionStart={() => {
            composing.current = true
          }}
          onCompositionEnd={(e) => {
            composing.current = false
            typeQuestion(e.currentTarget.value)
          }}
          onBlur={() => {
            composing.current = false
          }}
          onKeyDown={(e) => {
            if (composing.current || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
            if (e.key === 'Enter' && e.repeat && !e.shiftKey) {
              e.preventDefault()
              return
            }
            if (menu) {
              if (e.key === 'Escape') {
                e.preventDefault()
                setPick(false)
                if (token) change({ question: token.body })
                return
              }
              if (candidates.length) {
                if (['ArrowDown', 'ArrowUp'].includes(e.key)) {
                  e.preventDefault()
                  highlight(
                    (index + candidates.length + (e.key === 'ArrowDown' ? 1 : -1)) % candidates.length,
                  )
                  return
                }
                if ((e.key === 'Enter' && !e.shiftKey) || (e.key === 'Tab' && !e.shiftKey)) {
                  e.preventDefault()
                  selectRecipient(candidates[index]?.id || candidates[0].id)
                  return
                }
              }
            }
            if (e.key === 'Enter' && !e.shiftKey && !e.altKey) {
              e.preventDefault()
              if (!menu) send()
            }
          }}
        />
        <div className="composerBar">
          {ready && (
            <label>
              <input
                type="checkbox"
                checked={memory}
                disabled={locked}
                onChange={(e) => change(e.target.checked ? { memory: true } : withoutMemory)}
              />
              本次附带同组记忆
            </label>
          )}
          {active ? (
            <button className="danger" onClick={() => stop(active)}>
              <Square />
              停止任务
            </button>
          ) : (
            <button
              className="primary"
              onClick={send}
              disabled={!valid}
              title="Enter 发送，Shift + Enter 换行"
            >
              {pending
                ? '发送中…'
                : !info
                  ? statusError
                    ? '检测失败'
                    : '检测中…'
                  : (direct ? '发送给 ' : '转交给 ') + client.name}
              <ArrowUp />
            </button>
          )}
        </div>
        {active && (
          <small className="deskHint" role="status">
            正在处理 {active.cwd} 的任务，完成或停止后可再次发送。
          </small>
        )}
        {ready && !locked && !cwd.trim() && (
          <div className="deskNeedsFolder" role="status">
            <span>请先选择项目文件夹，也可以粘贴本机目录{paths.length ? '或点击最近项目' : ''}。</span>
            <button type="button" className="plain link" onClick={() => folderRef.current?.focus()}>
              输入目录
            </button>
          </div>
        )}
        {!locked && info && !direct && waiting && (
          <small className="deskHint" role="status">
            {client.name} 在此项目还有待回复的任务，请等待回复或在下方取消转交。
          </small>
        )}
        {ready && project && (
          <Sessions
            key={location}
            api={api}
            client={client}
            members={members}
            cwd={cwd.trim()}
            native={g.inject && client.canResume}
            memory={memory}
            resume={resume}
            change={change}
            locked={locked}
            revision={d.total}
            toast={toast}
          />
        )}
      </section>
      {token?.error && (
        <div className="deskError" role="alert">
          {token.error}
        </div>
      )}
      {current?.context && (
        <details className="deskContext">
          <summary>
            查看随任务发送的资料 ·{' '}
            {current.sources?.length > 0 && sourceNames(current.sources, d.clients) + ' · '}
            {current.context.length} 字符
          </summary>
          <ContextView text={current.context} clients={d.clients} />
        </details>
      )}
      {current && !current.context && memory && <small>本项目还没有可附带的记忆。</small>}
      {ready && cwd.trim() && !issue && !project && (
        <small className="deskHint" role="status">
          正在检查项目目录…
        </small>
      )}
      {issue && (
        <div className="deskError" role="alert">
          {issue.message}
          {issue.retryable && <span> 正在自动重试。</span>}
          <button className="plain link" disabled={locked} onClick={() => bump((v) => v + 1)}>
            重新检查
          </button>
        </div>
      )}
      {error && (
        <div className="deskError" role="alert">
          {error}
        </div>
      )}
      {pollError && <small role="status">{pollError}</small>}
      {info && (
        <small className="deskHint">
          {direct
            ? (Object.hasOwn(directHint, agent) ? directHint[agent] : '仅运行被指定的本机 CLI。') +
              '内容可能发往模型服务并消耗额度。'
            : '提交后在本机等待最多 1 小时，客户端领取后可能发往模型服务。' +
              (mcpOnly
                ? '请在该客户端的同一项目使用 MCP 收件箱 coagent_inbox 领取，并用 coagent_reply 回传。'
                : '请在该客户端打开同一项目的新会话。收到带标记的答复才会在这里显示。也可用 MCP 收件箱回复。')}{' '}
          Enter 发送，Shift + Enter 换行。
        </small>
      )}
      {thread.length === 0 ? (
        <div className="suggest">
          <small>试试这些问题</small>
          {examples.map((text) => (
            <button
              className="plain"
              disabled={locked}
              key={text}
              onClick={() => {
                change({ question: text })
                focus()
              }}
            >
              {text}
              <ArrowRight />
            </button>
          ))}
        </div>
      ) : (
        <div className="deskLog">
          <div className="row">
            <h2>项目讨论</h2>
            <small>临时保留 1 小时</small>
          </div>
          {[...thread].reverse().map((j) => {
            const peers = members.filter((c) => c.id !== j.agent)
            return (
              <article key={j.id} className="task">
                <div className="taskMeta">
                  <Logo id={j.agent} size={22} />
                  <b>{members.find((c) => c.id === j.agent)?.name || j.agent}</b>
                  <span role="status" className={j.state === 'error' ? 'failed' : ''}>
                    {j.progress}
                    {j.shared ? ' · 已同步' : ''}
                  </span>
                  <small>{new Date(j.start).toLocaleTimeString('zh-CN', { hour12: false })}</small>
                </div>
                <small className="taskPath">{j.cwd}</small>
                {j.sources?.length > 0 && (
                  <small className="taskPath">附带记忆 · {sourceNames(j.sources, d.clients)}</small>
                )}
                <div className="taskQuestion">{j.question}</div>
                {j.answer && (
                  <div className="taskAnswer">
                    {raw === j.id ? (
                      <div className="answerRaw">{j.answer}</div>
                    ) : (
                      <Reply text={j.answer} id={j.id} api={api} />
                    )}
                  </div>
                )}
                {j.state === 'done' ? (
                  <div className="taskTools">
                    <button
                      className="plain"
                      aria-pressed={raw === j.id}
                      onClick={() => setRaw(raw === j.id ? '' : j.id)}
                    >
                      {raw === j.id ? '排版' : '原文'}
                    </button>
                    <button
                      className="plain"
                      title="复制 Markdown 原文"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(j.answer)
                          toast('已复制回答')
                        } catch {
                          toast('复制失败，请选中回答后复制')
                        }
                      }}
                    >
                      <Copy />
                      复制
                    </button>
                    <button className="plain" disabled={locked} onClick={() => prepareDraft(j, j.agent)}>
                      引用追问
                    </button>
                    {peers.length === 1 ? (
                      <button
                        className="plain link"
                        disabled={locked}
                        onClick={() => prepareDraft(j, peers[0].id)}
                      >
                        交给 {peers[0].name} 复核
                        <ArrowRight />
                      </button>
                    ) : (
                      <select
                        aria-label="选择复核成员"
                        disabled={locked}
                        value=""
                        onChange={(e) => prepareDraft(j, e.target.value)}
                      >
                        <option value="" disabled>
                          @ 其他成员复核
                        </option>
                        {peers.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                ) : queued(j) ? (
                  <button className="plain" onClick={() => stop(j)}>
                    取消转交
                  </button>
                ) : (
                  j.state !== 'running' && (
                    <button
                      className="plain"
                      disabled={locked}
                      onClick={() => prepareDraft(j, j.agent, true)}
                    >
                      <RotateCcw />
                      重新编辑
                    </button>
                  )
                )}
              </article>
            )
          })}
        </div>
      )}
    </div>
  )
}
