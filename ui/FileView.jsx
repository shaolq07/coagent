import React, { memo, useCallback, useEffect, useRef, useState } from 'react'
import { ArrowUpRight, ChevronLeft, ChevronRight, Download, FileText, Minus, Plus, X } from 'lucide-react'
import Papa from 'papaparse'
import { Markdown } from './Markdown'
import { replyPaths } from './file-links.mjs'
import './files.css'

function decode(data) {
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(data)
  const binary = atob(data)
  return Uint8Array.from(binary, (ch) => ch.charCodeAt(0))
}

export const Reply = memo(function Reply({ text, id, api }) {
  const [request, setRequest] = useState(null)
  const openFile = useCallback((path) => setRequest({ path, id }), [id])
  return (
    <>
      <Markdown text={text} openFile={openFile} />
      {request && <FileDialog api={api} text={text} request={request} close={() => setRequest(null)} />}
    </>
  )
})

function FileDialog({ api, request, text, close }) {
  const ref = useRef()
  const [file, setFile] = useState(null)
  const [error, fail] = useState('')
  const [options, suggest] = useState([])
  const [path, edit] = useState(request.path)
  const [attempt, load] = useState(request)
  function retry(value) {
    const path = value.trim()
    if (!path) return
    edit(path)
    fail('')
    suggest([])
    load({ id: request.id, path })
  }
  useEffect(() => {
    const dialog = ref.current
    dialog.showModal()
    return () => dialog.close()
  }, [])
  useEffect(() => {
    let live = true
    async function preview() {
      let path = attempt.path
      let result
      try {
        result = await api('previewFile', attempt)
      } catch (e) {
        // Also recognize the error returned by the 0.3.3 and 0.4.0 servers.
        if (
          !live ||
          path !== request.path ||
          !['原链接指向的文件不存在。', '找不到文件或无法读取，请检查文件位置和权限。'].includes(e.message)
        )
          throw e
        const candidates = replyPaths(text, path)
        if (!candidates.length) throw e
        if (candidates.length > 1) {
          suggest(candidates)
          throw Error('这条回复提到了多个匹配目录，请选择要预览的路径。')
        }
        path = candidates[0]
        edit(path)
        result = await api('previewFile', { id: request.id, path })
      }
      if (!live) return
      const { data, ...meta } = result
      setFile({ ...meta, bytes: decode(data), resolved: path !== request.path ? path : '' })
    }
    preview().catch((e) => {
      if (live) fail(e.message)
    })
    return () => {
      live = false
    }
  }, [attempt, request, api, text])
  return (
    <dialog
      className="fileDialog"
      ref={ref}
      aria-label="文件预览"
      onCancel={(event) => {
        event.preventDefault()
        event.stopPropagation()
        close()
      }}
    >
      {file ? (
        <Viewer file={file} close={close} />
      ) : (
        <div className="fileStatus">
          <button className="icon" aria-label="关闭预览" onClick={close}>
            <X />
          </button>
          <FileText />
          <strong>{request.path.split(/[\\/]/).at(-1)}</strong>
          {error ? (
            <>
              <p role="alert">{error}</p>
              <form
                className="previewRetry"
                onSubmit={(e) => {
                  e.preventDefault()
                  retry(path)
                }}
              >
                {options.map((option) => (
                  <button type="button" key={option} onClick={() => retry(option)}>
                    {option}
                  </button>
                ))}
                <label>
                  核对当前项目内的文件路径
                  <input
                    aria-label="文件路径"
                    autoComplete="off"
                    spellCheck={false}
                    value={path}
                    maxLength={8192}
                    onChange={(e) => edit(e.target.value)}
                  />
                </label>
                <button type="submit" className="primary" disabled={!path.trim()}>
                  重新预览
                </button>
              </form>
            </>
          ) : (
            <p role="status">正在读取项目文件…</p>
          )}
        </div>
      )}
    </dialog>
  )
}

// Hand off a snapshot only to a new same-origin viewer. No file path,
// API token, model session or persistent file URL goes into the address bar.
function popOut(file, fail) {
  const id = crypto.randomUUID()
  const port = new BroadcastChannel('file-' + id)
  const timer = setTimeout(() => {
    port.close()
    fail('未能打开新窗口，请允许此页面弹出窗口。')
  }, 12000)
  port.onmessage = (e) => {
    if (e.data !== 'ready') return
    clearTimeout(timer)
    port.postMessage({ file, dark: !!document.querySelector('.app.night') })
    port.close()
  }
  window.open('/#preview=' + id, '_blank', 'popup,noopener,noreferrer,width=1100,height=850')
}
export function FileWindow({ channel }) {
  const [snapshot, setSnapshot] = useState(null)
  const [expired, setExpired] = useState(false)
  useEffect(() => {
    const port = new BroadcastChannel('file-' + channel)
    const timer = setTimeout(() => {
      port.close()
      setExpired(true)
    }, 12000)
    port.onmessage = (e) => {
      if (!e.data?.file) return
      clearTimeout(timer)
      document.title = e.data.file.name + ' · CoAgent'
      setSnapshot(e.data)
      port.close()
    }
    port.postMessage('ready')
    return () => {
      clearTimeout(timer)
      port.close()
    }
  }, [channel])
  return (
    <div className={'app fileWindow ' + (snapshot?.dark ? 'night' : 'day')}>
      {snapshot ? (
        <Viewer file={snapshot.file} />
      ) : (
        <div className="fileStatus">{expired ? '预览已失效，请从原回答重新打开。' : '正在打开预览…'}</div>
      )}
    </div>
  )
}

function saveFile(file) {
  const a = document.createElement('a')
  const url = URL.createObjectURL(new Blob([file.bytes], { type: 'application/octet-stream' }))
  a.href = url
  a.download = file.name + (/\.(?:js|mjs|cjs|html?|svg|ps1|cmd|bat|sh|vbs)$/i.test(file.name) ? '.txt' : '')
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}
function Viewer({ file, close }) {
  const [error, fail] = useState('')
  const size =
    file.size >= 1048576
      ? (file.size / 1048576).toFixed(1) + ' MB'
      : Math.max(1, Math.round(file.size / 1024)) + ' KB'
  return (
    <div className="viewer">
      <div className="viewerHead">
        <FileText />
        <div title={file.resolved || file.name}>
          <b>{file.name}</b>
          <small>
            {size}
            {file.resolved && ' · ' + file.resolved}
          </small>
        </div>
        {close && (
          <button
            className="plain"
            aria-label="新窗口预览"
            onClick={() => {
              fail('')
              popOut(file, fail)
            }}
          >
            <ArrowUpRight />
            新窗口
          </button>
        )}
        <button className="plain" onClick={() => saveFile(file)}>
          <Download />
          下载
        </button>
        {close && (
          <button className="icon" aria-label="关闭预览" onClick={close}>
            <X />
          </button>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      <Content file={file} />
    </div>
  )
}

function decodeText(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes)
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('gb18030').decode(bytes)
  }
}
function sheet(file) {
  const text = decodeText(file.bytes)
  const parsed = Papa.parse(text, {
    delimiter: /\.tsv$/i.test(file.name) ? '\t' : '',
    preview: 201,
    skipEmptyLines: true,
  })
  const rows = parsed.data.slice(0, 200).map((r) => r.slice(0, 48).map((c) => c.slice(0, 1200)))
  return {
    sections: [{ title: '数据', rows }],
    truncated:
      parsed.data.length > 200 || parsed.data.some((r) => r.length > 48 || r.some((c) => c.length > 1200)),
  }
}
function Office({ data }) {
  const [index, select] = useState(0)
  const section = data.sections[index]
  if (!section) return <div className="fileStatus">没有可预览的内容，请下载原文件查看。</div>
  return (
    <>
      <div className="fileBar">
        {data.sections.length > 1 ? (
          <select
            aria-label="选择章节或工作表"
            value={index}
            onChange={(e) => select(Number(e.target.value))}
          >
            {data.sections.map((s, i) => (
              <option key={i} value={i}>
                {s.title}
              </option>
            ))}
          </select>
        ) : (
          <b>{section.title}</b>
        )}
        <small>{data.truncated ? '仅显示部分内容，可下载完整文件' : '内容预览'}</small>
      </div>
      <div className="fileScroll" key={index}>
        {section.rows?.length > 0 && (
          <table className="fileGrid">
            <tbody>
              {section.rows.map((row, i) => (
                <tr key={i}>
                  {row.map((cell, j) => (
                    <td key={j}>{cell}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {section.paragraphs?.length > 0 && (
          <div className="paper">
            {section.paragraphs.map((p, i) => (
              <p key={i}>{p}</p>
            ))}
          </div>
        )}
      </div>
    </>
  )
}
function Zoom({ value, set }) {
  return (
    <>
      <button className="icon" disabled={value <= 0.5} aria-label="缩小" onClick={() => set(value - 0.25)}>
        <Minus />
      </button>
      <button className="plain" title="恢复适合宽度" onClick={() => set(1)}>
        {Math.round(100 * value)}%
      </button>
      <button className="icon" disabled={value >= 3} aria-label="放大" onClick={() => set(value + 0.25)}>
        <Plus />
      </button>
    </>
  )
}
function Media({ file }) {
  const [src, setSrc] = useState('')
  const [error, fail] = useState(false)
  const [zoom, setZoom] = useState(1)
  useEffect(() => {
    const url = URL.createObjectURL(new Blob([file.bytes], { type: file.mime }))
    setSrc(url)
    return () => URL.revokeObjectURL(url)
  }, [file])
  if (error) return <div className="fileStatus">浏览器无法解码此文件，请下载后打开。</div>
  if (!src) return null
  const MediaTag = file.type === 'audio' ? 'audio' : 'video'
  return (
    <>
      {file.type === 'image' && (
        <div className="fileBar">
          <Zoom value={zoom} set={setZoom} />
        </div>
      )}
      <div className="fileScroll fileMedia">
        {file.type === 'image' ? (
          <img src={src} alt={file.name} onError={() => fail(true)} style={{ width: zoom * 100 + '%' }} />
        ) : (
          <MediaTag src={src} controls onError={() => fail(true)} />
        )}
      </div>
    </>
  )
}

function Pdf({ file }) {
  const [pdf, setPdf] = useState(null)
  const [number, page] = useState(1)
  const [zoom, setZoom] = useState(1)
  const [error, fail] = useState('')
  const [width, measure] = useState(0)
  const viewport = useRef()
  const mount = useRef()
  useEffect(() => {
    const node = viewport.current
    const observer = new ResizeObserver(() => measure(node.clientWidth))
    observer.observe(node)
    let live = true,
      task
    async function load() {
      const source = '/pdf/build/pdf.min.mjs'
      const lib = await import(/* @vite-ignore */ source)
      if (!live) return
      lib.GlobalWorkerOptions.workerSrc = '/pdf/build/pdf.worker.min.mjs'
      lib.GlobalWorkerOptions.rendererSrc = '/pdf/build/pdf.renderer.min.mjs'
      task = lib.getDocument({
        data: file.bytes.slice(),
        cMapUrl: '/pdf/cmaps/',
        cMapPacked: true,
        standardFontDataUrl: '/pdf/standard_fonts/',
        wasmUrl: '/pdf/wasm/',
        isEvalSupported: false,
        enableXfa: false,
        maxImageSize: 32000000,
      })
      const doc = await task.promise
      if (live) setPdf(doc)
    }
    load().catch((e) => {
      if (live)
        fail(e.name === 'PasswordException' ? 'PDF 已加密，请下载后打开。' : 'PDF 加载失败，请下载后查看。')
    })
    return () => {
      live = false
      observer.disconnect()
      task?.destroy().catch(() => {})
    }
  }, [file])
  useEffect(() => {
    if (!pdf || !width) return
    let live = true,
      task
    async function paint() {
      const page = await pdf.getPage(number)
      if (!live) return
      const unit = page.getViewport({ scale: 1 })
      const target = Math.max(160, width - 40) * zoom
      const scale = Math.min(target / unit.width, 5000 / unit.height, 5000 / unit.width)
      const display = page.getViewport({ scale })
      const ratio = Math.min(
        window.devicePixelRatio || 1,
        2,
        Math.sqrt(16000000 / (display.width * display.height)),
      )
      const canvas = document.createElement('canvas')
      canvas.width = Math.ceil(display.width * ratio)
      canvas.height = Math.ceil(display.height * ratio)
      canvas.style.width = display.width + 'px'
      canvas.style.height = display.height + 'px'
      canvas.setAttribute('aria-label', 'PDF 第 ' + number + ' 页')
      task = page.render({ canvas, viewport: display, transform: [ratio, 0, 0, ratio, 0, 0] })
      await task.promise
      if (live) mount.current.replaceChildren(canvas)
    }
    paint().catch(() => {
      if (live) fail('此页暂时无法显示，请下载原 PDF 查看。')
    })
    return () => {
      live = false
      task?.cancel()
    }
  }, [pdf, width, number, zoom])
  function jump(n) {
    viewport.current.scrollTop = 0
    mount.current.replaceChildren()
    page(n)
  }
  return (
    <>
      {pdf && (
        <div className="fileBar">
          <button
            className="icon"
            aria-label="上一页 PDF"
            disabled={number === 1}
            onClick={() => jump(number - 1)}
          >
            <ChevronLeft />
          </button>
          <span>
            {number} / {pdf.numPages}
          </span>
          <button
            className="icon"
            aria-label="下一页 PDF"
            disabled={number >= pdf.numPages}
            onClick={() => jump(number + 1)}
          >
            <ChevronRight />
          </button>
          <Zoom value={zoom} set={setZoom} />
        </div>
      )}
      <div ref={viewport} className="fileScroll pdfScroll">
        {error ? (
          <div className="fileStatus" role="alert">
            {error}
          </div>
        ) : (
          !pdf && <div className="fileStatus">正在加载 PDF…</div>
        )}
        <div ref={mount} />
      </div>
    </>
  )
}
const Content = memo(function Content({ file }) {
  const type = file.type
  if (type === 'pdf') return <Pdf file={file} />
  if (['image', 'audio', 'video'].includes(type)) return <Media file={file} />
  if (type === 'table' || file.office) return <Office data={file.office || sheet(file)} />
  if (type === 'text' || type === 'markdown') {
    const text = decodeText(file.bytes)
    return (
      <div className="fileScroll">
        {type === 'markdown' && text.length <= 64000 ? (
          <div className="paper">
            <Markdown text={text} />
          </div>
        ) : (
          <pre>{text}</pre>
        )}
      </div>
    )
  }
  return <div className="fileStatus">{file.warning || '暂不支持此格式的预览，请下载后打开。'}</div>
})
