import { constants } from 'node:fs'
import { lstat, open, realpath, stat } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isUtf8 } from 'node:buffer'
import { scope } from './store.mjs'

const MiB = 1024 * 1024
const win = process.platform === 'win32'
const outside = '仅可预览当前项目范围内的本机文件。'
const denied = '不能预览敏感文件、链接、目录或特殊设备。'
const invalid = '文件内容与扩展名不符，或文件格式暂不支持。'
class PreviewError extends Error {}
function requireFile(value, reason = outside) {
  if (!value) throw new PreviewError(reason)
}

const formats = new Map()
function allow(list, type, mime, mb, validate) {
  for (const ext of list.split(' ')) formats.set(ext, { type, mime, limit: mb * MiB, validate })
}
const starts =
  (signature, offset = 0) =>
  (buf) =>
    buf.toString('latin1', offset, offset + signature.length) === signature
const riff = (name) => (buf) => starts('RIFF')(buf) && starts(name, 8)(buf)
function text(buf) {
  // Validate a decoded view only. Downloads must retain the original bytes.
  const encoding = starts('\xff\xfe')(buf)
    ? 'utf-16le'
    : starts('\xfe\xff')(buf)
      ? 'utf-16be'
      : starts('\xef\xbb\xbf')(buf) || isUtf8(buf)
        ? 'utf-8'
        : 'gb18030'
  try {
    const body = new TextDecoder(encoding, { fatal: true }).decode(buf)
    return !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]|-----BEGIN [^-\r\n]*PRIVATE KEY-----/i.test(body)
  } catch {
    return false
  }
}

allow('pdf', 'pdf', 'application/pdf', 24, starts('%PDF-'))
allow('png', 'image', 'image/png', 16, starts('\x89PNG\r\n\x1a\n'))
allow('jpg jpeg jfif', 'image', 'image/jpeg', 16, starts('\xff\xd8\xff'))
allow('gif', 'image', 'image/gif', 16, (b) => starts('GIF87a')(b) || starts('GIF89a')(b))
allow('webp', 'image', 'image/webp', 16, riff('WEBP'))
allow('bmp', 'image', 'image/bmp', 16, starts('BM'))
allow('avif', 'image', 'image/avif', 16, (b) => starts('ftypavif', 4)(b) || starts('ftypavis', 4)(b))
allow('mp3', 'audio', 'audio/mpeg', 32, (b) => starts('ID3')(b) || (b[0] === 255 && (b[1] & 224) === 224))
allow('wav', 'audio', 'audio/wav', 32, riff('WAVE'))
allow('flac', 'audio', 'audio/flac', 32, starts('fLaC'))
allow('ogg oga opus', 'audio', 'audio/ogg', 32, starts('OggS'))
allow('m4a', 'audio', 'audio/mp4', 32, starts('ftyp', 4))
allow('mp4 m4v', 'video', 'video/mp4', 32, starts('ftyp', 4))
allow('webm', 'video', 'video/webm', 32, starts('\x1aE\xdf\xa3'))
allow('ogv', 'video', 'video/ogg', 32, starts('OggS'))
allow('mov', 'video', 'video/quicktime', 32, starts('ftyp', 4))
allow('md markdown', 'markdown', 'text/markdown', 2, text)
allow('csv', 'table', 'text/csv', 4, text)
allow('tsv', 'table', 'text/tab-separated-values', 4, text)
allow(
  'txt log rst tex srt vtt json jsonl jsonc yaml yml toml xml ini cfg sql css less scss html htm svg ' +
    'js jsx mjs cjs ts tsx vue svelte py pyw ipynb rb php go rs java kt swift c h cc cpp hpp cs ' +
    'm r jl lua dart scala sh bash zsh ps1 cmd bat diff patch graphql proto',
  'text',
  'text/plain',
  2,
  text,
)

// A signature check only. office.mjs owns ZIP directory validation and
// decompression limits before extracting any preview content.
function documentPackage(...markers) {
  return (buf) =>
    starts('PK\x03\x04')(buf) &&
    buf.includes('PK\x05\x06') &&
    !buf.includes('vbaProject.bin') &&
    markers.some((marker) => buf.includes(marker))
}
const office = 'application/vnd.openxmlformats-officedocument.'
allow('docx', 'docx', office + 'wordprocessingml.document', 16, documentPackage('word/document.xml'))
allow(
  'xlsx',
  'xlsx',
  office + 'spreadsheetml.sheet',
  16,
  documentPackage('xl/workbook.xml', 'xl/worksheets/'),
)
allow(
  'pptx',
  'pptx',
  office + 'presentationml.presentation',
  16,
  documentPackage('ppt/presentation.xml', 'ppt/slides/'),
)
allow('odt ods odp', 'download', 'application/octet-stream', 16, documentPackage('content.xml'))
allow('epub', 'download', 'application/octet-stream', 16, documentPackage('META-INF/container.xml'))
allow('rtf', 'download', 'application/octet-stream', 16, starts('{\\rtf'))

const privateName =
  /^(?:\.env(?:\.|$)|\.(?:git|hg|svn|ssh|aws|azure|gnupg|kube|docker|config|codex|claude|dsh|gemini|npmrc|netrc|pypirc)(?:$|\.)|id_(?:rsa|ed25519|ecdsa|dsa)(?:$|\.))|(?:^|[._ -])(?:credentials?|secrets?|tokens?|auth|oauth|passwords?|passwd|api[-_]?keys?|private[-_]?keys?|keyring|cookies?|凭据|密码|密钥)(?:[._ -]|$)|\.(?:pem|pfx|p12|key|keystore|kdbx|env)(?:\.|$)/i
const device = /^(?:con|conin\$|conout\$|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/i

function localPath(value) {
  requireFile(typeof value === 'string' && value.length > 0 && value.length <= 8192)
  // Reject UNC, Windows device paths, drive-relative paths and alternate data
  // streams before making any filesystem calls, including on encoded links.
  requireFile(!/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(value) && !/^[\\/]{2}/.test(value))
  const path = win ? value.replace(/^\/([a-z]:[\\/])/i, '$1') : value
  const body = win ? path.replace(/^[a-z]:[\\/]/i, '') : path
  requireFile(!/[:*?"<>|]/.test(body) && !(win && /^[\\/]/.test(path)))
  const parts = body.split(/[\\/]/)
  requireFile(parts.length < 256)
  for (const part of parts) {
    if (part === '.' || part === '..') continue
    requireFile(!privateName.test(part) && !device.test(part) && !/[. ]$/.test(part), denied)
  }
  return path
}

function linkPath(value) {
  requireFile(typeof value === 'string' && value.length > 0 && value.length <= 8192)
  const anchor = /(?:#L\d+(?:C\d+)?(?:-L?\d+(?:C\d+)?)?|:\d+(?::\d+)?)$/i
  let path = /^file%3a/i.test(value) ? decodeURIComponent(value) : value
  if (/^file:/i.test(path)) {
    const url = new URL(path.replace(anchor, ''))
    requireFile(!url.host && !url.search && !url.hash && /^file:(?:\/|[a-z]:[\\/])/i.test(path))
    path = fileURLToPath(url)
  } else if (/%[0-9a-f]{2}/i.test(path)) path = decodeURIComponent(path)
  return localPath(path.replace(anchor, ''))
}

function within(root, path) {
  const sub = relative(root, path)
  return !isAbsolute(sub) && sub !== '..' && !sub.startsWith('..' + sep)
}

function activeRoot(store, gid, cwd) {
  const group = store.groups().find((g) => g.id === gid && !g.paused)
  requireFile(group, '请选择已启用的互联组。')
  const root = scope(group, cwd)
  requireFile(root && dirname(root) !== root)
  return { group, root }
}

// Reject symlinks and Windows junctions before following them, including
// links in parent directories. Then recheck the OS's canonical spelling.
async function checkedPath(path) {
  const root = parse(path).root
  let part = root
  for (const name of path.slice(root.length).split(sep)) {
    part = join(part, name)
    requireFile(!(await lstat(part)).isSymbolicLink(), denied)
  }
  return localPath(await realpath(path))
}

async function verifyScope(group, root, file) {
  requireFile(within(root, file))
  if (group.scope === 'custom') {
    requireFile(scope(group, dirname(file)) === root)
  } else {
    // Without Git, project() falls back to the selected directory itself.
    // Ordinary subdirectories remain readable, nested repositories do not.
    for (let dir = dirname(file); relative(root, dir); dir = dirname(dir)) {
      requireFile(within(root, dir))
      requireFile(
        !(await lstat(join(dir, '.git')).catch((err) => {
          if (err.code !== 'ENOENT') throw err
        })),
      )
    }
  }
}

// An agent may use Windows 8.3 names even when the desk already stored the
// long project path. Check the project prefix before looking up any child.
async function projectTarget(root, dir, requested) {
  const target = resolve(dir, requested)
  if (!win || !isAbsolute(requested) || within(root, target)) return target
  const drive = parse(root).root
  requireFile(parse(target).root.toLowerCase() === drive.toLowerCase())
  const names = root.slice(drive.length).split(sep)
  const parts = target.slice(drive.length).split(sep)
  requireFile(parts.length > names.length)
  for (const [i, name] of names.entries()) {
    const part = parts[i]
    requireFile(part.toLowerCase() === name.toLowerCase() || /^[^.]{1,6}~\d+(?:\.[^.]{1,3})?$/.test(part))
  }
  const prefix = join(drive, ...parts.slice(0, names.length))
  requireFile(relative(root, await checkedPath(prefix)) === '')
  return join(root, ...parts.slice(names.length))
}

async function readFile(store, { gid, cwd, path }) {
  const requested = linkPath(path)
  const selected = localPath(cwd)
  const absolute = resolve(selected)
  requireFile(isAbsolute(selected) && dirname(absolute) !== absolute)
  const dir = await checkedPath(absolute)
  requireFile((await stat(dir)).isDirectory(), '请选择本机上存在的项目目录。')
  const { group, root } = activeRoot(store, gid, dir)
  const target = await projectTarget(root, dir, requested)
  requireFile(within(root, target) && relative(root, target))
  const file = await checkedPath(target)
  await verifyScope(group, root, file)
  const name = basename(file)
  const format = formats.get(extname(name).slice(1).toLowerCase())
  requireFile(format, invalid)
  const before = await lstat(file, { bigint: true })
  requireFile(before.isFile() && before.nlink === 1n, denied)
  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)
  const handle = await open(file, flags)
  try {
    const info = await handle.stat({ bigint: true })
    requireFile(
      info.isFile() && info.nlink === 1n && info.ino === before.ino && info.dev === before.dev,
      denied,
    )
    requireFile((await realpath(file)) === file)
    requireFile(info.size <= format.limit, '文件超过 ' + format.limit / MiB + ' MiB，请在原应用中查看。')
    // Bound the read even if the file grows while the preview is being built.
    const data = Buffer.alloc(Number(info.size))
    let offset = 0
    while (offset < data.length) {
      const { bytesRead } = await handle.read(data, offset, data.length - offset, offset)
      requireFile(bytesRead, '文件正在变化，请重新打开。')
      offset += bytesRead
    }
    const after = await handle.stat({ bigint: true })
    requireFile(
      after.size === info.size && after.mtimeNs === info.mtimeNs && after.nlink === 1n,
      '文件正在变化，请重新打开。',
    )
    requireFile(format.validate(data), invalid)
    const current = activeRoot(store, gid, dir)
    requireFile(current.root === root)
    await verifyScope(current.group, root, file)
    return { name, mime: format.mime, type: format.type, data: data.toString('base64'), size: data.length }
  } finally {
    await handle.close()
  }
}

export async function readProjectFile(store, request) {
  try {
    return await readFile(store, request)
  } catch (error) {
    // Native filesystem errors often include the absolute path.
    if (error instanceof PreviewError) throw error
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR')
      throw new PreviewError('原链接指向的文件不存在。')
    if (['EACCES', 'EPERM', 'EBUSY'].includes(error.code))
      throw new PreviewError('文件被占用或没有读取权限，请检查权限后重试。')
    if (error instanceof URIError || error instanceof TypeError) throw new PreviewError('文件链接格式有误。')
    throw new PreviewError('无法读取文件，请稍后重试。')
  }
}
