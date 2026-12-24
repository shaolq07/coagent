import React, { useState } from 'react'
import { Markdown } from './Markdown'

const roleNames = { user: '提问', assistant: '回答', note: '笔记' }
export function sourceNames(sources, clients) {
  return sources
    .map(({ agent, count }) => (clients.find((c) => c.id === agent)?.name || agent) + ' ' + count + ' 条')
    .join('、')
}
function parts(text) {
  const lines = text.split('\n')
  const blocks = []
  const start = lines.indexOf('[CoAgent:memory]')
  if (start === 0) {
    const items = JSON.parse(lines[2])
    if (!Array.isArray(items) || lines[3] !== '[/CoAgent:memory]') throw Error()
    blocks.push(...items)
  }
  if (start !== 0 || lines.length > 4) {
    const ref = JSON.parse(lines.at(-1))
    if (!ref.answer) throw Error()
    blocks.push({ from: ref.from, role: 'quote', question: ref.question, text: ref.answer })
  }
  return blocks
}
export default function ContextView({ text, clients }) {
  const [raw, setRaw] = useState(false)
  let blocks = []
  try {
    blocks = parts(text)
  } catch {}
  if (!blocks.length) return <pre>{text}</pre>
  return (
    <div className="contextView">
      <div className="row">
        <small>{blocks.length} 条参考资料</small>
        <button className="plain link" onClick={() => setRaw((v) => !v)}>
          {raw ? '按来源查看' : '查看发送原文'}
        </button>
      </div>
      {raw ? (
        <pre>{text}</pre>
      ) : (
        blocks.map((item, i) => (
          <div key={i} className="contextItem">
            <small>
              {clients.find((c) => c.id === item.from)?.name || item.from} ·{' '}
              {item.role === 'quote' ? '本次引用' : roleNames[item.role] || '留言'}
              {item.kind && ' · ' + item.kind}
              {item.time && ' · ' + new Date(item.time).toLocaleString('zh-CN', { hour12: false })}
            </small>
            {item.project && <small className="contextProject">{item.project}</small>}
            {item.role === 'quote' && <div>{item.question}</div>}
            {['quote', 'assistant'].includes(item.role) ? (
              <Markdown text={item.text || item.message} />
            ) : (
              <div>{item.text || item.message}</div>
            )}
          </div>
        ))
      )}
    </div>
  )
}
