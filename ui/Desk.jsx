import React, { useEffect, useRef, useState } from 'react'
import {
  ArrowUp,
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
import ContextView from './ContextView'

const targets = { codex: 'Codex', claude: 'Claude Code' }
const other = (id) => (id === 'codex' ? 'claude' : 'codex')
const examples = ['梳理这个项目目前的进度和下一步', '复核最近的改动，指出需要补测的地方']
export function FolderButton({ api, onPick, label = '选择文件夹', disabled = false }) {
  const [pending, setPending] = useState(false)
  const [error, fail] = useState('')
  const choose = async () => {
    if (pending) return
    setPending(true)
    fail('')
    try {
      const { path } = await api('chooseFolder')
      if (path) onPick(path)
    } catch (e) {
      fail(e.message)
    } finally {
      setPending(false)
    }
  }
  return (
    <>
      <button type="button" className="folderPick" onClick={choose} disabled={pending || disabled}>
        <FolderOpen />
        {pending ? '选择中…' : label}
      </button>
      {error && <small role="alert">{error}</small>}
    </>
  )
}

export function Desk({ d, api, go, toast, Logo, session, refresh, show }) {
  const groupOf = (id) => d.groups.find((g) => g.members.includes(id))
  const defaultAgent = groupOf('codex')?.paused === false ? 'codex' : groupOf('claude') ? 'claude' : 'codex'
  const [form, update] = useState(
    () => session.current || { cwd: '', question: '', agent: defaultAgent, replyTo: '', memory: true },
  )
  const change = (patch) => update((old) => ({ ...old, ...patch }))
  const [info, setInfo] = useState()
  const [jobs, setJobs] = useState([])
  const [preview, setPreview] = useState(null)
  const [issue, setIssue] = useState('')
  const [error, fail] = useState('')
  const [pending, sending] = useState(false)
  const [revision, bump] = useState(0)
  const questionRef = useRef(null)
  const serial = useRef(0)
  const { agent, cwd, replyTo, memory, question } = form
  const g = groupOf(agent)
  const active = jobs.find((j) => j.state === 'running')
  const quoted = jobs.find((j) => j.id === replyTo)
  const ready = g && !g.paused
  const available = info?.available[agent]
  const paths = [
    ...new Set([...(g?.roots || []), ...d.projects.filter((p) => p.gid === g?.id).map((p) => p.project)]),
  ]
  const key = JSON.stringify([agent, cwd, replyTo, memory, g?.id, g?.updated, g?.paused])
  const valid = ready && available && preview?.key === key && !pending && !active && question.trim()
  const poll = async () => {
    const n = ++serial.current
    const result = await api('deskList')
    if (serial.current === n) setJobs(result.jobs)
  }
  useEffect(() => {
    session.current = form
  }, [form, session])
  useEffect(() => {
    let live = true
    api('deskStatus')
      .then((s) => {
        if (!live) return
        setInfo(s)
        update((f) => (f.cwd ? f : { ...f, cwd: s.recent || (g?.roots.length === 1 && g.roots[0]) || '' }))
      })
      .catch((e) => fail(e.message))
    poll().catch((e) => fail(e.message))
    return () => {
      live = false
      serial.current++
    }
  }, [revision])
  useEffect(() => {
    const t = setInterval(() => poll().catch((e) => fail(e.message)), active || d.running ? 850 : 30000)
    return () => clearInterval(t)
  }, [active?.id, d.running])
  useEffect(() => {
    if (jobs.length && !active) refresh().catch(() => {})
  }, [jobs.at(-1)?.state])
  useEffect(() => {
    let live = true
    setPreview(null)
    setIssue('')
    if (!cwd.trim() || !ready) return
    const t = setTimeout(
      () =>
        api('deskPreview', { agent, cwd: cwd.trim(), replyTo, memory })
          .then((p) => {
            if (live) setPreview({ ...p, key })
          })
          .catch((e) => {
            if (live) setIssue(e.message)
          }),
      220,
    )
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [key, revision, jobs.at(-1)?.state, d.total])
  const send = async () => {
    if (!valid) return
    sending(true)
    fail('')
    try {
      await api('deskStart', {
        agent,
        cwd: cwd.trim(),
        path: preview.cwd,
        gid: g.id,
        context: preview.context,
        memory,
        replyTo,
        question,
      })
      change({ question: '', replyTo: '' })
      await poll()
    } catch (e) {
      fail(e.message)
      bump((v) => v + 1)
    } finally {
      sending(false)
    }
  }
  const focus = () => requestAnimationFrame(() => questionRef.current?.focus())
  const stop = async () => {
    try {
      await api('deskStop', { id: active.id })
      await poll()
    } catch (e) {
      fail(e.message)
    }
  }
  const clear = () =>
    show({
      title: '清空协作台记录？',
      body: '清空本次服务中所有项目的临时对话。已同步的共享记忆仍会保留，可在「共享记忆」中单独删除。',
      confirm: '清空记录',
      ok: async () => {
        await api('deskClear')
        change({ replyTo: '' })
        await poll()
      },
    })
  const cite = (job, target) => {
    change({
      agent: target,
      cwd: job.cwd,
      replyTo: job.id,
      question:
        question || (target === job.agent ? '' : '请独立复核这份回答，说明哪些结论有依据、哪些还需要验证。'),
    })
    fail('')
    focus()
  }
  return (
    <div className="desk">
      <div className="title">
        <div>
          <h1>协作台</h1>
          <p>选择项目提问，或把回答交给另一位成员复核。</p>
        </div>
        {jobs.length > 0 && (
          <button className="plain" disabled={!!active || pending} onClick={clear}>
            清空记录
          </button>
        )}
      </div>
      <div className="deskTools">
        <div className="targets" aria-label="选择执行方">
          {Object.entries(targets).map(([id, name]) => (
            <button
              key={id}
              className="plain"
              aria-pressed={agent === id}
              onClick={() => {
                if (id === agent) return
                change({ agent: id, replyTo: groupOf(id)?.id === g?.id ? replyTo : '' })
                fail('')
              }}
              disabled={!!active || pending}
            >
              <Logo id={id} size={22} />
              {name}
            </button>
          ))}
        </div>
        <div className="folderRow">
          <input
            list="desk-projects"
            aria-label="协作项目目录"
            value={cwd}
            disabled={!!active || pending}
            onChange={(e) => {
              change({ cwd: e.target.value, replyTo: '' })
              fail('')
            }}
            placeholder="选择已有项目或输入绝对路径"
          />
          <datalist id="desk-projects">
            {paths.map((p) => (
              <option key={p} value={p} />
            ))}
          </datalist>
          {d.picker && (
            <FolderButton
              api={api}
              disabled={!!active || pending}
              onPick={(path) => change({ cwd: path, replyTo: '' })}
            />
          )}
        </div>
      </div>
      {!ready ? (
        <div className="notice">
          <span>
            {targets[agent]} {g ? '所在的互联组已暂停。' : '尚未加入已保存的互联组。'}
          </span>
          <button onClick={() => go('network')}>
            去设置互联
            <ArrowRight />
          </button>
        </div>
      ) : info && !available ? (
        <div className="notice">
          <span>找不到 {targets[agent]} 命令行程序。请先在本机安装 CLI 并登录。</span>
          <button onClick={() => bump((v) => v + 1)}>重新检测</button>
        </div>
      ) : (
        <div className="deskMeta">
          <span>
            <ShieldCheck />
            只读分析 · {g.name}
            {g.scope === 'global' ? ' · 全局共享' : ''}
          </span>
          <span>{g.live ? '完成后同步问答' : '未开启持续同步'}</span>
        </div>
      )}
      <section className="compose">
        {replyTo && (
          <div className="cite">
            <CornerDownRight />
            引用 {targets[quoted?.agent] || '先前'} 的回答<span>{quoted?.answer.slice(0, 76)}</span>
            <button className="icon" aria-label="取消引用" onClick={() => change({ replyTo: '' })}>
              <X />
            </button>
          </div>
        )}
        <textarea
          ref={questionRef}
          aria-label="协作任务"
          placeholder={'让 ' + targets[agent] + ' 分析当前项目…'}
          value={question}
          maxLength={8000}
          disabled={pending}
          onChange={(e) => change({ question: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
              e.preventDefault()
              send()
            }
          }}
        />
        <div className="composerBar">
          {ready && g.inject ? (
            <label>
              <input
                type="checkbox"
                checked={memory}
                disabled={pending || !!active}
                onChange={(e) => change({ memory: e.target.checked })}
              />
              附带同组记忆
            </label>
          ) : (
            <small>自动加载已关闭</small>
          )}
          {active ? (
            <button className="danger" onClick={stop}>
              <Square />
              停止任务
            </button>
          ) : (
            <button className="primary" onClick={send} disabled={!valid} title="Ctrl + Enter">
              {pending ? '发送中…' : '发送给 ' + targets[agent]}
              <ArrowUp />
            </button>
          )}
        </div>
      </section>
      {preview?.context && (
        <details className="deskContext">
          <summary>查看随任务发送的资料 · {preview.context.length} 字符</summary>
          <ContextView text={preview.context} clients={d.clients} />
        </details>
      )}
      {preview && !preview.context && memory && g?.inject && <small>当前项目暂无可附带的同组记忆。</small>}
      {issue && (
        <div className="deskError" role="alert">
          {issue}
        </div>
      )}
      {error && (
        <div className="deskError" role="alert">
          {error}
        </div>
      )}
      <small className="deskHint">
        发送将调用本机 CLI，问题、所附资料及读取的项目内容可能发往模型服务并消耗额度。仅选择信任的目录。Ctrl +
        Enter 发送。
      </small>
      {jobs.length === 0 ? (
        <div className="suggest">
          <small>试试这些问题</small>
          {examples.map((text) => (
            <button
              className="plain"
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
            <h2>最近任务</h2>
            <small>本机临时保留 1 小时，最多 12 条</small>
          </div>
          {[...jobs].reverse().map((j) => (
            <article key={j.id} className="task">
              <div className="taskMeta">
                <Logo id={j.agent} size={22} />
                <b>{targets[j.agent]}</b>
                <span role="status" className={j.state === 'error' ? 'failed' : ''}>
                  {j.progress}
                  {j.shared ? ' · 已同步' : ''}
                </span>
                <small>{new Date(j.start).toLocaleTimeString('zh-CN', { hour12: false })}</small>
              </div>
              <small className="taskPath">{j.cwd}</small>
              <div className="taskQuestion">{j.question}</div>
              {j.answer && (
                <div className="taskAnswer" tabIndex={0}>
                  {j.answer}
                </div>
              )}
              {j.state === 'done' ? (
                <div className="taskTools">
                  <button
                    className="plain"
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
                  <button className="plain" disabled={!!active || pending} onClick={() => cite(j, j.agent)}>
                    引用追问
                  </button>
                  {groupOf(other(j.agent))?.id === j.gid && (
                    <button
                      className="plain link"
                      disabled={!!active || pending}
                      onClick={() => cite(j, other(j.agent))}
                    >
                      交给 {targets[other(j.agent)]} 复核
                      <ArrowRight />
                    </button>
                  )}
                </div>
              ) : (
                j.state !== 'running' && (
                  <button
                    className="plain"
                    disabled={!!active || pending}
                    onClick={() => {
                      change({ agent: j.agent, question: j.question, cwd: j.cwd, replyTo: '' })
                      focus()
                    }}
                  >
                    <RotateCcw />
                    重新编辑
                  </button>
                )
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  )
}
