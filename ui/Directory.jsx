import React, { useEffect, useState } from 'react'
import { Search, ExternalLink, Copy, Check, ChevronRight } from 'lucide-react'

function Guide({ client }) {
  return client.url ? (
    <a className="manual" target="_blank" rel="noreferrer" href={client.url}>
      官方文档 <ExternalLink />
    </a>
  ) : null
}

export function Directory({ api, Logo, add }) {
  const [picked, select] = useState([])
  const [search, query] = useState(''),
    [items, put] = useState(),
    [name, rename] = useState('')
  const [error, fail] = useState(''),
    [pending, setPending] = useState(false),
    [custom, mode] = useState(false)
  useEffect(() => {
    api('catalog')
      .then(({ items }) =>
        put(
          items.sort(
            (a, b) =>
              Number(b.present) - Number(a.present) ||
              Number(b.detected) - Number(a.detected) ||
              Number(b.native) - Number(a.native),
          ),
        ),
      )
      .catch((e) => fail(e.message))
  }, [])
  async function submit(p) {
    if (pending) return
    fail('')
    setPending(true)
    try {
      await add(p)
    } catch (e) {
      fail(e.message)
      setPending(false)
    }
  }
  const filtered = items?.filter((c) =>
    [c.name, c.id, ...c.bin].join(' ').toLowerCase().includes(search.trim().toLowerCase()),
  )
  return (
    <div className="directory">
      <div className="modes">
        {['Agent 目录', '自定义 MCP'].map((s, i) => (
          <button
            key={s}
            aria-pressed={custom === !!i}
            onClick={() => {
              mode(!!i)
              fail('')
            }}
          >
            {s}
          </button>
        ))}
      </div>
      {custom ? (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            submit({ name: name.trim() })
          }}
        >
          <p>
            适用于支持本地 stdio 的 MCP 客户端。每个名称会获得独立身份，可在同组内检索记忆、写入笔记和留言。
          </p>
          <label>
            Agent 名称
            <input
              maxLength={40}
              value={name}
              placeholder="例如 My Agent"
              onChange={(e) => rename(e.target.value)}
            />
          </label>
          <button className="primary" disabled={pending || !name.trim()}>
            添加到成员列表 <ChevronRight />
          </button>
        </form>
      ) : (
        <>
          <div className="directorySearch">
            <Search />
            <input
              type="search"
              aria-label="搜索 Agent"
              placeholder="搜索 Cursor、OpenCode、Copilot…"
              value={search}
              onChange={(e) => query(e.target.value)}
            />
          </div>
          <div className="directoryList">
            {filtered?.map((c) => (
              <div
                className="entry"
                key={c.id}
                onClick={(e) => {
                  if (!pending && !e.target.closest('a,button'))
                    select((prev) =>
                      prev.includes(c.id) ? prev.filter((id) => id !== c.id) : [...prev, c.id],
                    )
                }}
              >
                <Logo id={c.id} size={28} />
                <div>
                  <b>{c.name}</b>
                  {c.detected && <small className="found">{c.present ? '已检测到' : '仅发现配置'}</small>}
                  <div className="entryMeta">
                    <small className={'chip' + (c.native ? ' good' : '')}>{c.method}</small>
                    <Guide client={c} />
                  </div>
                  <small className="hint">{c.notice || c.hint}</small>
                </div>
                <button
                  className="pickAgent"
                  disabled={pending}
                  aria-label={'添加 ' + c.name}
                  aria-pressed={picked.includes(c.id)}
                  onClick={() =>
                    select((prev) =>
                      prev.includes(c.id) ? prev.filter((id) => id !== c.id) : [...prev, c.id],
                    )
                  }
                >
                  {picked.includes(c.id) && <Check />}
                </button>
              </div>
            ))}
            {!filtered?.length && (
              <p>{items ? '没有匹配的可添加项。已添加的 Agent 可在成员列表中找到。' : '正在读取本机目录…'}</p>
            )}
          </div>
        </>
      )}
      {error && (
        <div className="notice bad" role="alert">
          {error}
        </div>
      )}
      <div className="row pickFooter">
        <small>
          {custom ? '保存互联组后，按配置指南在客户端启用。' : '支持多选，添加到草稿后可核对配置。'}
        </small>
        {!custom && (
          <button
            className="primary"
            disabled={pending || !picked.length}
            onClick={() => submit({ ids: picked })}
          >
            添加所选{picked.length ? ' · ' + picked.length : ''}
          </button>
        )}
      </div>
    </div>
  )
}

export function McpGuide({ client, api, initial }) {
  const [cwd, choose] = useState(initial),
    [result, set] = useState(''),
    [error, fail] = useState(''),
    [copied, mark] = useState(false)
  useEffect(() => {
    let live = true
    set('')
    fail('')
    mark(false)
    const handle = setTimeout(
      () =>
        api('mcp', { agent: client.id, cwd: cwd.trim() })
          .then((r) => {
            if (live) set(r.text)
          })
          .catch((e) => {
            if (live) fail(e.message)
          }),
      150,
    )
    return () => {
      live = false
      clearTimeout(handle)
    }
  }, [cwd, client.id])
  const [guide, ...parts] = result.split('\n\n')
  const code = parts.join('\n\n')
  return (
    <>
      <p>
        {client.native
          ? '可选的 MCP 工具提供主动检索、笔记和留言。'
          : '此成员需要通过 MCP 主动读写记忆，不会自动导入历史或加载上下文。'}
        配置包含本机路径，请勿提交到仓库。
      </p>
      <label>
        固定项目目录（可选）
        <input
          list="paths"
          placeholder="留空时使用客户端的启动目录"
          value={cwd}
          onChange={(e) => choose(e.target.value)}
        />
      </label>
      <small>如果客户端从其他目录启动，可在此填写项目绝对路径，并仅在对应项目中使用这份配置。</small>
      {error && (
        <p role="alert" className="notice bad">
          {error}
        </p>
      )}
      {code && (
        <>
          <p>{guide}</p>
          <pre>{code}</pre>
          <div className="row">
            <Guide client={client} />
            <button
              className="primary"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(code)
                  mark(true)
                } catch {
                  fail('无法访问剪贴板，请手动选中并复制配置。')
                }
              }}
            >
              {copied ? <Check /> : <Copy />}
              {copied ? '已复制' : '复制配置'}
            </button>
          </div>
          <small>
            保存互联组并在客户端启用 coagent 后，试着说「调用 coagent_peers
            列出同组成员」。成功后这里会记录一次 MCP 调用。
          </small>
        </>
      )}
    </>
  )
}

export function CursorBindings({ api, refresh }) {
  const [items, put] = useState([]),
    [bucket, select] = useState(''),
    [cwd, set] = useState('')
  const [msg, say] = useState(''),
    [error, fail] = useState(''),
    [busy, lock] = useState(true)
  function pick(items, value) {
    select(value)
    set(items.find((c) => c.bucket === value)?.cwd || '')
    say('')
    fail('')
  }
  useEffect(() => {
    api('buckets')
      .then(({ items }) => {
        put(items)
        pick(items, items[0]?.bucket || '')
      })
      .catch((e) => fail(e.message))
      .finally(() => lock(false))
  }, [])
  const bound = items.find((c) => c.bucket === bucket)?.cwd
  async function save(dir) {
    lock(true)
    say('')
    fail('')
    try {
      await api('bind', { bucket, cwd: dir })
      const { items } = await api('buckets')
      put(items)
      pick(items, bucket)
      await refresh()
      say(dir ? '已绑定，正在更新索引。' : '已解绑，已清除对应的历史索引。')
    } catch (e) {
      fail(e.message)
    } finally {
      lock(false)
    }
  }
  return (
    <>
      <p>
        Cursor 的历史文件夹不能可靠还原成项目路径。请核对目录，只为需要共享的项目绑定。未绑定的历史不会读取。
      </p>
      {items.length ? (
        <>
          <label>
            Cursor 历史目录
            <select value={bucket} disabled={busy} onChange={(e) => pick(items, e.target.value)}>
              {items.map((c) => (
                <option key={c.bucket} value={c.bucket}>
                  {c.cwd ? '已绑定 · ' : ''}
                  {c.bucket}
                </option>
              ))}
            </select>
          </label>
          <label>
            对应项目的绝对路径
            <input
              list="paths"
              disabled={busy}
              placeholder="输入本机项目路径"
              value={cwd}
              onChange={(e) => {
                set(e.target.value)
                say('')
              }}
            />
          </label>
          <div className="actions">
            <button
              className="primary"
              disabled={busy || !cwd.trim() || cwd.trim() === bound}
              onClick={() => save(cwd.trim())}
            >
              保存绑定
            </button>
            {bound && (
              <button disabled={busy} onClick={() => save('')}>
                解除绑定
              </button>
            )}
          </div>
        </>
      ) : (
        <small>{busy ? '正在检测…' : '没有找到 ~/.cursor/projects 下的 agent-transcripts 文件夹。'}</small>
      )}
      {msg && <p role="status">{msg}</p>}
      {error && (
        <p className="notice bad" role="alert">
          {error}
        </p>
      )}
    </>
  )
}
