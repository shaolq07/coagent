import { crc32, inflateRawSync } from 'node:zlib'
import { SaxesParser } from 'saxes'

const MiB = 1024 * 1024
const sectionLimit = 32
const rowLimit = 200
const columnLimit = 48
const utf8 = new TextDecoder('utf-8', { fatal: true })

class PreviewError extends Error {}
function check(ok, message = 'Office 文件格式无效或已损坏。') {
  if (!ok) throw new PreviewError(message)
}

const tooLarge = 'Office 文件过大或结构过于复杂，无法安全预览。'
const unsafe = '此文件包含不支持的外部引用或不安全的 XML 内容。'

// Only read selected OOXML parts in memory. Bound both advertised lengths and
// actual zlib output. No filesystem extraction, encryption, ZIP64, or volumes.
function archive(data) {
  check(data instanceof Uint8Array)
  check(data.byteLength <= 20 * MiB, tooLarge)
  const b = Buffer.from(data.buffer, data.byteOffset, data.byteLength)
  const u16 = (p) => b.readUInt16LE(p)
  const u32 = (p) => b.readUInt32LE(p)
  let end = b.length - 22
  const first = Math.max(0, end - 65535)
  while (end >= first && (u32(end) !== 0x06054b50 || end + 22 + u16(end + 20) !== b.length)) end--
  check(end >= first && !u32(end + 4))
  const count = u16(end + 10)
  let p = u32(end + 16)
  check(count === u16(end + 8) && p + u32(end + 12) === end)
  check(count <= 4096, tooLarge)
  const offset = p
  const entries = new Map()
  let total = 0
  const ranges = []
  for (let i = 0; i < count; i++) {
    check(p + 46 <= end && u32(p) === 0x02014b50)
    const flags = u16(p + 8),
      method = u16(p + 10),
      crc = u32(p + 16)
    const packed = u32(p + 20),
      size = u32(p + 24),
      n = u16(p + 28),
      local = u32(p + 42)
    check(!(flags & 0x2061) && (method === 0 || method === 8) && !u16(p + 34))
    total += size
    check(n && n <= 1024 && total <= 256 * MiB, tooLarge)
    const raw = b.subarray(p + 46, p + 46 + n)
    const path = utf8.decode(raw)
    check(!entries.has(path) && !/^\/|[\\:\x00-\x1f]|(?:^|\/)\.\.?(?:\/|$)/.test(path), unsafe)
    check(local + 30 <= offset && u32(local) === 0x04034b50)
    check(u16(local + 6) === flags && u16(local + 8) === method && u16(local + 26) === n)
    check(raw.equals(b.subarray(local + 30, local + 30 + n)))
    const start = local + 30 + n + u16(local + 28)
    check(start + packed <= offset && (method !== 0 || packed === size))
    ranges.push([local, start + packed])
    entries.set(path, { start, packed, size, method, crc })
    p += 46 + n + u16(p + 30) + u16(p + 32)
  }
  check(p === end)
  // A forged directory must not make us inflate overlapping compressed data.
  ranges.sort((a, b) => a[0] - b[0])
  for (let i = 1; i < ranges.length; i++) check(ranges[i][0] >= ranges[i - 1][1])
  let budget = 24 * MiB,
    nodes = 400000,
    compressed = 20 * MiB
  function read(path, events) {
    const entry = entries.get(path)
    check(entry)
    const { start, packed, size, method, crc } = entry
    budget -= size
    compressed -= packed
    check(size <= 8 * MiB && budget >= 0 && compressed >= 0, tooLarge)
    const slice = b.subarray(start, start + packed)
    const bytes = method === 8 ? inflateRawSync(slice, { maxOutputLength: Math.max(1, size) }) : slice
    check(bytes.length === size && crc32(bytes) === crc)
    const xml =
      bytes[0] === 0xff && bytes[1] === 0xfe
        ? new TextDecoder('utf-16le', { fatal: true }).decode(bytes)
        : bytes[0] === 0xfe && bytes[1] === 0xff
          ? new TextDecoder('utf-16be', { fatal: true }).decode(bytes)
          : utf8.decode(bytes)
    check(!/<!DOCTYPE|<!ENTITY/i.test(xml), unsafe)
    const parser = new SaxesParser()
    let depth = 0,
      attrs = 0
    parser.on('doctype', () => check(false, unsafe))
    parser.on('processinginstruction', () => check(false, unsafe))
    parser.on('opentagstart', ({ name }) => {
      attrs = 0
      check(++depth <= 96 && --nodes >= 0 && name.length <= 256, tooLarge)
    })
    parser.on('attribute', ({ name, value }) =>
      check(++attrs <= 96 && name.length <= 256 && value.length <= 65536, tooLarge),
    )
    parser.on('opentag', ({ name, attributes }) => events.open?.(localName(name), attributes))
    parser.on('closetag', ({ name }) => {
      depth--
      events.close?.(localName(name))
    })
    if (events.text) {
      parser.on('text', events.text)
      parser.on('cdata', events.text)
    }
    parser.write(xml).close()
  }
  return { entries, read }
}

function localName(name) {
  return name.slice(name.lastIndexOf(':') + 1)
}

// Never dereference a URL. Ordinary hyperlink labels remain plain text.
// Only workbook or presentation relations can select additional XML members.
function relationships(zip, folder, main) {
  const links = new Map()
  const wanted = folder + '/_rels/' + main + '.rels'
  for (const path of zip.entries.keys()) {
    if (!path.endsWith('.rels')) continue
    zip.read(path, {
      open(tag, attrs) {
        if (tag !== 'Relationship') return
        const { Id, Type, Target, TargetMode } = attrs
        check(Target && Target.length <= 4096)
        if (
          TargetMode?.toLowerCase() === 'external' ||
          /^(?:[a-z][\w+.-]*:|\/\/)|[\\\x00-\x1f]/i.test(Target.trim())
        ) {
          check(Type?.endsWith('/hyperlink') && /^(?:https?:\/\/|mailto:)/i.test(Target), unsafe)
          return
        }
        if (path !== wanted || !Id) return
        check(!links.has(Id))
        const name = Target.startsWith('/') ? Target.slice(1) : folder + '/' + Target
        links.set(Id, name)
      },
    })
  }
  return links
}

function orderedParts(zip, sheets, output) {
  const folder = sheets ? 'xl' : 'ppt'
  const main = sheets ? 'workbook.xml' : 'presentation.xml'
  const pattern = sheets ? /^xl\/worksheets\/sheet(\d+)\.xml$/ : /^ppt\/slides\/slide(\d+)\.xml$/
  const allowed = sheets ? /^xl\/worksheets\/[^/]+\.xml$/ : /^ppt\/slides\/[^/]+\.xml$/
  const links = relationships(zip, folder, main)
  const physical = [...zip.entries.keys()]
    .filter((name) => pattern.test(name))
    .sort((a, b) => Number(pattern.exec(a)[1]) - Number(pattern.exec(b)[1]))
  const parts = []
  const index = folder + '/' + main
  if (zip.entries.has(index))
    zip.read(index, {
      open(tag, attrs) {
        if (tag !== (sheets ? 'sheet' : 'sldId')) return
        if (parts.length >= sectionLimit) {
          output.truncated = true
          return
        }
        const id = attrs['r:id'] ?? Object.entries(attrs).find(([key]) => key.endsWith(':id'))?.[1]
        const path = links.size ? links.get(id) : physical[parts.length]
        check(path && allowed.test(path) && zip.entries.has(path), unsafe)
        parts.push({ path, name: attrs.name })
      },
    })
  if (parts.length) return parts
  check(physical.length)
  if (physical.length > sectionLimit) output.truncated = true
  return physical.slice(0, sectionLimit).map((path) => ({ path }))
}

function paragraphs(zip, path, output) {
  const lines = []
  let line = '',
    inside = false,
    text = false
  zip.read(path, {
    open(tag) {
      if (tag === 'p') inside = true
      if (!inside) return
      if (tag === 't') text = true
      if (tag === 'tab') line += '\t'
      if (tag === 'br' || tag === 'cr') line += '\n'
    },
    text(value) {
      if (text) line += value
    },
    close(tag) {
      if (tag === 't') text = false
      if (tag !== 'p') return
      if (line.trim()) {
        if (lines.length >= 1000) output.truncated = true
        else {
          const value = output.take(line, 16000)
          if (value) lines.push(value)
        }
      }
      inside = false
      line = ''
    },
  })
  return lines
}

function strings(zip) {
  const path = 'xl/sharedStrings.xml',
    values = []
  if (!zip.entries.has(path)) return values
  let raw = '',
    reading = false,
    phonetic = false
  zip.read(path, {
    open(tag) {
      if (tag === 'si') raw = ''
      if (tag === 'rPh') phonetic = true
      if (tag === 't' && !phonetic) reading = true
    },
    text(value) {
      if (reading) raw += value
    },
    close(tag) {
      if (tag === 't') reading = false
      if (tag === 'rPh') phonetic = false
      if (tag === 'si') {
        check(values.length < 120000, tooLarge)
        values.push(raw)
      }
    },
  })
  return values
}

function columnIndex(reference) {
  const match = /^([a-z]{1,3})[1-9]\d*$/i.exec(reference)
  check(match)
  let n = 0
  for (const letter of match[1].toUpperCase()) n = n * 26 + letter.charCodeAt(0) - 64
  return n - 1
}

function table(zip, path, shared, output) {
  const rows = []
  let row,
    col,
    type,
    raw,
    reading = false,
    phonetic = false
  zip.read(path, {
    open(tag, attrs) {
      if (tag === 'row') {
        const n = attrs.r === undefined ? rows.length + 1 : Number(attrs.r)
        check(Number.isInteger(n) && n > 0)
        if (n > rowLimit) {
          output.truncated = true
          row = null
          return
        }
        while (rows.length < n) rows.push([])
        row = rows[n - 1]
        col = -1
      }
      if (!row) return
      if (tag === 'c') {
        type = attrs.t
        col = attrs.r ? columnIndex(attrs.r) : col + 1
        if (col >= columnLimit) output.truncated = true
        raw = ''
      }
      if (tag === 'rPh') phonetic = true
      // Ignore formulas and display cached values only.
      if (tag === 'v' || (tag === 't' && !phonetic && type === 'inlineStr')) reading = true
    },
    text(value) {
      if (reading && row && col < columnLimit) raw += value
    },
    close(tag) {
      if (tag === 'v' || tag === 't') reading = false
      if (tag === 'rPh') phonetic = false
      if (tag === 'row') row = null
      if (tag !== 'c' || !row || col < 0 || col >= columnLimit) return
      while (row.length <= col) row.push('')
      let value = raw
      if (type === 's') value = /^\d+$/.test(raw) ? (shared[Number(raw)] ?? '') : ''
      if (type === 'b') value = raw === '1' ? 'TRUE' : raw === '0' ? 'FALSE' : raw
      row[col] = output.take(value, 2048)
    },
  })
  return rows
}

export function previewOffice(type, buffer) {
  check(['docx', 'xlsx', 'pptx'].includes(type), '暂不支持此 Office 格式。')
  try {
    const zip = archive(buffer)
    const sections = []
    let remaining = 120000
    const output = {
      truncated: false,
      take(text, n) {
        const kept = Math.min(remaining, n, text.length)
        remaining -= kept
        if (kept < text.length) this.truncated = true
        return text.slice(0, kept)
      },
    }
    if (type === 'docx') {
      relationships(zip, 'word', 'document.xml')
      sections.push({ title: '正文', paragraphs: paragraphs(zip, 'word/document.xml', output) })
    } else {
      const sheets = type === 'xlsx'
      const parts = orderedParts(zip, sheets, output)
      const shared = sheets ? strings(zip) : []
      for (const [i, part] of parts.entries()) {
        if (remaining === 0) {
          output.truncated = true
          break
        }
        if (sheets)
          sections.push({
            title: output.take(part.name || '工作表 ' + (i + 1), 128),
            rows: table(zip, part.path, shared, output),
          })
        else sections.push({ title: '第 ' + (i + 1) + ' 页', paragraphs: paragraphs(zip, part.path, output) })
      }
    }
    return { sections, truncated: output.truncated }
  } catch (error) {
    if (error instanceof PreviewError) throw error
    throw new PreviewError('Office 文件已损坏或无法安全预览。')
  }
}
