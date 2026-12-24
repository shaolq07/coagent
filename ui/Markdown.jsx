import React, { memo, useState } from 'react'
import { parseMarkdown } from './file-links.mjs'
import { Copy, Check, FileText } from 'lucide-react'
import './markdown.css'

// Only generate the tags below. HTML and image URLs in model output must
// never mount active elements or automatically load external content.
function webLink(href) {
  try {
    const url = new URL(href)
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) return url.href
  } catch {}
}
function CodeBlock({ text, lang }) {
  const [status, setStatus] = useState('')
  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      setStatus('已复制')
    } catch {
      setStatus('请手动复制')
    }
    setTimeout(() => setStatus(''), 2000)
  }
  return (
    <div className="answerCode">
      <div>
        <span>{lang?.split(/\s/)[0] || '代码'}</span>
        <button type="button" className="plain" onClick={copy}>
          {status === '已复制' ? <Check /> : <Copy />}
          {status || '复制代码'}
        </button>
      </div>
      <pre tabIndex={0}>
        <code>{text}</code>
      </pre>
    </div>
  )
}
function render(tokens, openFile) {
  return tokens.map((t, i) => {
    const body = t.tokens ? render(t.tokens, openFile) : t.text
    switch (t.type) {
      case 'space':
      case 'def':
        return null
      case 'br':
        return <br key={i} />
      case 'hr':
        return <hr key={i} />
      case 'paragraph':
        return <p key={i}>{body}</p>
      case 'heading': {
        const Tag = 'h' + Math.max(2, t.depth)
        return <Tag key={i}>{body}</Tag>
      }
      case 'strong':
      case 'em':
      case 'del':
      case 'blockquote':
        return React.createElement(t.type, { key: i }, body)
      case 'code':
        return <CodeBlock key={i} text={t.text} lang={t.lang} />
      case 'codespan':
        return <code key={i}>{t.text}</code>
      case 'localFile':
        return openFile ? (
          <button
            key={i}
            type="button"
            className="plain fileLink"
            title={t.path}
            onClick={() => openFile(t.path)}
          >
            <FileText />
            {t.text}
            <span>预览</span>
          </button>
        ) : (
          <span key={i} title={t.path}>
            {t.text}
          </span>
        )
      case 'link': {
        const href = webLink(t.href)
        return href ? (
          <a key={i} href={href} rel="noopener noreferrer" target="_blank">
            {body}
          </a>
        ) : (
          <React.Fragment key={i}>{body}</React.Fragment>
        )
      }
      case 'image':
        return <span key={i}>{t.text || '图片'}</span>
      case 'checkbox':
        return (
          <React.Fragment key={i}>
            <input type="checkbox" checked={t.checked} disabled />{' '}
          </React.Fragment>
        )
      case 'list': {
        const List = t.ordered ? 'ol' : 'ul'
        return (
          <List key={i} start={t.ordered ? t.start : undefined}>
            {t.items.map((item, j) => (
              <li className={item.task ? 'answerCheck' : undefined} key={j}>
                {render(item.tokens, openFile)}
              </li>
            ))}
          </List>
        )
      }
      case 'table': {
        const cells = (row, Cell) =>
          row.map((c, j) => (
            <Cell key={j} style={{ textAlign: c.align || 'left' }}>
              {render(c.tokens, openFile)}
            </Cell>
          ))
        return (
          <div key={i} className="answerTable" tabIndex={0}>
            <table>
              <thead>
                <tr>{cells(t.header, 'th')}</tr>
              </thead>
              <tbody>
                {t.rows.map((row, j) => (
                  <tr key={j}>{cells(row, 'td')}</tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      }
      default:
        return <React.Fragment key={i}>{body ?? t.raw}</React.Fragment>
    }
  })
}

export const Markdown = memo(function Markdown({ text, openFile }) {
  try {
    return <div className="answerBody">{render(parseMarkdown(text), openFile)}</div>
  } catch {
    return <div className="answerRaw">{text}</div>
  }
})

// Keep the source intact for copying, citations and subsequent model turns.
function excerpt(tokens) {
  return tokens
    .map((t) => {
      if (t.items) return excerpt(t.items)
      if (t.header) return [t.header, ...t.rows].map(excerpt).join(' ')
      if (t.tokens)
        return (
          excerpt(t.tokens) + (t.block || ['heading', 'paragraph', 'list_item'].includes(t.type) ? ' ' : '')
        )
      return t.text ?? ' '
    })
    .join('')
}
export function summary(text, limit = 340) {
  try {
    return excerpt(parseMarkdown(text.slice(0, limit + 250)))
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, limit)
  } catch {
    return text.slice(0, limit)
  }
}
