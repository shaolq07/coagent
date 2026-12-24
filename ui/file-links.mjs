import { Marked } from 'marked'

// Keep destinations verbatim. Only the local service can authorize a path,
// decode it for this platform and check that the file actually exists.
const rooted = /^(?:[a-z]:[\\/]|\.{1,2}[\\/]|\/|file:\/\/)/i
const location = /(?::\d+){1,2}|#L\d+(?:C\d+)?(?:-L?\d+(?:C\d+)?)?/
const stripLocation = new RegExp('(?:' + location.source + ')$', 'i')
const suffix = new RegExp(/\.[a-z][\w-]{0,14}/.source + '(?:' + location.source + ')?')
const fileEnd = new RegExp(suffix.source + '$', 'i')
function isLocal(path, explicit = false) {
  if (
    !path ||
    /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069<>"|*?]/.test(path) ||
    /^(?:[\\/]{2}|file:\/\/(?!\/(?![\\/])|localhost\/))/i.test(path)
  )
    return false
  if (rooted.test(path)) return explicit || fileEnd.test(path)
  if (/^[^/\\]*:|^[#~\\]/.test(path)) return false
  return fileEnd.test(path) && (explicit || /^[\p{L}\p{N}_.@-]+[\\/]/u.test(path))
}
function file(path, label, raw) {
  let name = path.split(/[\\/]/).pop().replace(stripLocation, '')
  try {
    name = decodeURIComponent(name)
  } catch {}
  return { type: 'localFile', raw, path, text: label || name || path }
}

// Model output often omits <...> around a destination with spaces. Parse
// those links before Markdown can split the path or unescape Windows \\_.
// This hook runs only in inline content, never inside a fenced code block.
const markdown = new Marked({
  gfm: true,
  breaks: true,
  tokenizer: {
    link(src) {
      const match = /^!?\[([^\[\]\r\n]{0,512})\]\(/.exec(src)
      if (!match) return false
      const start = match[0].length
      let depth = 1
      for (let i = start; i < Math.min(src.length, start + 4096); i++) {
        if (src[i] === '\n') break
        if (src[i] === '(') depth++
        if (src[i] !== ')' || --depth) continue
        const dest = src.slice(start, i).trim()
        if (!/[\s\\]/.test(dest)) break
        const path = dest.replace(/\s+(?:"[^"]*"|'[^']*')$/, '').replace(/^<(.+)>$/, '$1')
        if (!isLocal(path, true)) break
        const label = match[1].trim().replace(/^(\*\*|`)(.+)\1$/, '$2')
        return file(path, label, src.slice(0, i + 1))
      }
      return false
    },
  },
})

// Bare prose needs both a path prefix and a filename extension. Bound the
// scan to one phrase and keep surrounding punctuation outside the button.
const before = /(?:^|(?<=[\s("'“‘（【，：、])|(?<=[:\p{Script=Han}])(?=[a-z]:[\\/]))/u
const absolute =
  /(?:\/?[a-z]:[\\/]|file:\/\/(?:localhost)?\/(?:[a-z]:\/)?|\/(?![\\/])|\.{1,2}[\\/])[^\n:?"<>|`*，。；：！？、]{0,1024}?/
const relative = /[\p{L}\p{N}_.-]+[\\/][^\s:?"<>|`*，。；：！？、]{0,1024}?/
const after = /(?![\w/\\]|\.[\w])/
const bare = new RegExp(
  before.source + '(?:' + absolute.source + '|' + relative.source + ')' + suffix.source + after.source,
  'giu',
)
function splitText(tokens) {
  const raw = tokens.map((t) => t.raw).join('')
  const parts = []
  let offset = 0
  function literal(value) {
    if (value) parts.push({ type: 'text', raw: value, text: value.replace(/\\([!-/:-@\[-`{-~])/g, '$1') })
  }
  for (const match of raw.matchAll(bare)) {
    const path = match[0]
    if (!isLocal(path)) continue
    literal(raw.slice(offset, match.index))
    parts.push(file(path, '', path))
    offset = match.index + path.length
  }
  if (!offset) return tokens
  literal(raw.slice(offset))
  return parts
}
const plain = (t) => t && !t.tokens && (t.type === 'text' || t.type === 'escape')
// The lexer sees /_draft_/ inside a filename as italic text. Rejoin only
// when it sits between path separators, or immediately before an extension.
function pathPart(tokens, i) {
  return (
    tokens[i]?.type === 'em' &&
    tokens[i].raw.startsWith('_') &&
    /[\\/]$/.test(tokens[i - 1].raw) &&
    /^[\\/.]/.test(tokens[i + 1]?.raw)
  )
}
function visit(tokens) {
  const result = []
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    if (plain(t)) {
      const start = i
      while (plain(tokens[i + 1]) || pathPart(tokens, i + 1)) i++
      result.push(...splitText(tokens.slice(start, i + 1)))
    } else if (t.type === 'link' || t.type === 'image') {
      const label = t.autolink ? '' : (t.tokens?.map((part) => part.text).join('') ?? t.text)
      result.push(isLocal(t.href, true) ? file(t.href, label, t.raw) : t)
    } else if (t.type === 'codespan' && isLocal(t.text)) {
      result.push(file(t.text, '', t.raw))
    } else {
      if (t.tokens) t.tokens = visit(t.tokens)
      if (t.items) t.items = visit(t.items)
      if (t.header) for (const cell of [t.header, ...t.rows].flat()) cell.tokens = visit(cell.tokens)
      result.push(t)
    }
  }
  return result
}

export function parseMarkdown(text) {
  const tokens = markdown.lexer(text)
  return Object.assign(visit(tokens), { links: tokens.links })
}

// A reply may cite "exam/final/_work/audit.json:1–5" and abbreviate the
// neighbouring PDF to "_work/paper.pdf". Only use directories present in
// this answer. Never walk the filesystem or reduce a link to its basename.
export function replyPaths(text, requested) {
  function parts(value) {
    if (!value || value.length > 4096 || /[:%?#<>|"*\x00-\x1f]/.test(value)) return
    const items = value.replaceAll('\\', '/').replace(/^\.\//, '').split('/')
    if (items.some((p) => !p || p === '.' || p === '..' || p.startsWith('~'))) return
    return items
  }
  const target = parts(requested)
  if (!target || target.length < 2 || !fileEnd.test(requested)) return []
  const name = target.pop()
  const found = new Set()
  markdown.walkTokens(parseMarkdown(text), (token) => {
    if (found.size >= 6) return
    const value = token.type === 'localFile' ? token.path : token.type === 'codespan' ? token.text : ''
    if (!value) return
    const ref = value.replace(/:\d+(?:[-–—]\d+)?$/, '').replace(stripLocation, '')
    const dir = /[\\/]$/.test(ref)
      ? parts(ref.slice(0, -1))
      : fileEnd.test(ref)
        ? parts(ref)?.slice(0, -1)
        : null
    if (!dir || dir.length <= target.length) return
    const offset = dir.length - target.length
    if (target.every((part, i) => part === dir[offset + i])) found.add([...dir, name].join('/'))
  })
  return [...found]
}
