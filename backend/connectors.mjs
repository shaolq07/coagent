import { randomUUID } from 'node:crypto'
import {
  accessSync,
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { basename, delimiter, dirname, isAbsolute, join } from 'node:path'
import {
  applyEdits,
  createScanner,
  findNodeAtLocation,
  getNodeValue,
  modify,
  parseTree,
  SyntaxKind,
} from 'jsonc-parser'

const events = ['SessionStart', 'UserPromptSubmit', 'Stop']
const tag = 'CoAgent · 本地项目交接'
const bridge = '@deepseek-ai/dsh-hooks-codex'
const windows = process.platform === 'win32'

function location(agent, home) {
  if (!isAbsolute(home)) throw new Error('请提供用户目录的绝对路径')
  const config = (key, fallback) => {
    const override = home === homedir() && process.env[key]
    if (override && !isAbsolute(override)) throw new Error(key + ' 必须是绝对路径')
    return override || join(home, fallback)
  }
  switch (agent) {
    case 'codex':
      return join(config('CODEX_HOME', '.codex'), 'hooks.json')
    case 'claude':
      return join(config('CLAUDE_CONFIG_DIR', '.claude'), 'settings.json')
    case 'antigravity':
      return join(home, '.gemini', 'config', 'hooks.json')
    case 'dsh':
      return join(config('DSH_HOME', '.dsh'), 'coagent-hooks.json')
    default:
      throw new Error('不支持的客户端')
  }
}

// Older npm builds silently ignore "args", launching the executable without its script.
// Read package metadata only, never execute a PATH command to detect the version.
function oldClaude() {
  for (const dir of (process.env.PATH || '').split(delimiter).filter(isAbsolute)) {
    if (windows && existsSync(join(dir, 'claude.exe'))) return false
    if (!existsSync(join(dir, windows ? 'claude.cmd' : 'claude'))) continue
    try {
      const file = join(dir, windows ? '' : '../lib', 'node_modules/@anthropic-ai/claude-code/package.json')
      const [major, minor, patch] = JSON.parse(readFileSync(file, 'utf8')).version.split('.').map(Number)
      return major < 2 || (major === 2 && (minor < 1 || (minor === 1 && patch < 139)))
    } catch {
      return false
    }
  }
  return false
}

function handler(agent, command) {
  if (typeof command !== 'string' || /[\0\r\n]/.test(command) || !command.trim()) {
    throw new Error('无效的启动命令')
  }
  const quoted = /^"[^"]+"(?: "[^"]*")*$/.test(command)
  const argv = quoted ? command.slice(1, -1).split('" "') : null
  // Leave enough headroom for PowerShell / Git Bash cold starts on Windows.
  const hook = { type: 'command', command, timeout: windows && ['codex', 'claude'].includes(agent) ? 12 : 5 }
  if (agent !== 'antigravity') hook.statusMessage = tag
  if (argv && agent === 'claude' && !oldClaude()) {
    hook.command = argv[0]
    hook.args = argv.slice(1)
  } else if (argv && windows && (agent === 'dsh' || agent === 'codex')) {
    // Current native Codex and the default DSH profile launch through PowerShell.
    hook.command = '& ' + argv.map((value) => "'" + value.replaceAll("'", "''") + "'").join(' ')
  } else if (argv && (agent === 'claude' || !windows)) {
    hook.command = argv.map((value) => "'" + value.replaceAll("'", "'\\''") + "'").join(' ')
  } else if (windows && /%[^%]+%/.test(command)) {
    throw new Error('路径包含 cmd.exe 会展开的 %变量%，请换用其他目录')
  }
  return hook
}

function read(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (!stat) return null
  if (!stat.isFile() || stat.nlink > 1) throw new Error('配置文件为链接或不是普通文件，已停止写入')
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(path))
}

// Stage beside the target to keep replacement atomic, including on Windows.
function replace(path, before, after, vault, rollback = false) {
  if (before === after) return
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  const base = path + '.coagent-' + Date.now() + '-' + randomUUID()
  const temp = base + '.tmp'
  const options = { flag: 'wx', mode: 0o600, flush: true }
  try {
    if (after !== null) writeFileSync(temp, after, options)
    if (before !== null && !rollback) {
      if (vault) mkdirSync(vault, { recursive: true, mode: 0o700 })
      writeFileSync(vault ? join(vault, basename(base) + '.bak') : base + '.bak', before, options)
    }
    if (read(path) !== before) throw new Error('配置已被其他程序修改，请重试')
    if (after === null) unlinkSync(path)
    else renameSync(temp, path)
  } finally {
    if (existsSync(temp)) unlinkSync(temp)
  }
}

// Preflight must not create directories or backups, even on a first install.
function plannedFile(path, before, after) {
  if (before !== after) {
    let dir = dirname(path)
    while (dirname(dir) !== dir && !statSync(dir, { throwIfNoEntry: false })) dir = dirname(dir)
    if (!statSync(dir).isDirectory()) throw Error('配置目录不可用 ' + dir)
    accessSync(dir, constants.W_OK)
    if (before !== null) accessSync(path, constants.W_OK)
  }
  return { path, before, after }
}

function applyFile({ path, before, after }, rollback = false) {
  const expected = rollback ? after : before
  if (read(path) !== expected) throw Error('配置已被其他程序修改，请重试 ' + path)
  replace(path, expected, rollback ? before : after, undefined, rollback)
}

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

function parse(text) {
  const errors = []
  const tree = parseTree(text, errors, { allowTrailingComma: true })
  if (errors.length || tree?.type !== 'object') throw new Error('配置不是有效的 JSON 对象，已保留原文件')
  function check(node) {
    if (node.type === 'object') {
      const keys = node.children.map((prop) => prop.children[0].value)
      if (keys.length !== new Set(keys).size) throw new Error('配置含重复字段，已保留原文件')
    }
    node.children?.forEach(check)
  }
  check(tree)
  return getNodeValue(tree)
}

function put(text, path, value) {
  return applyEdits(text, modify(text, path, value, {}))
}

// Remove exactly one member and its separator. Preserve adjacent comments, including
// comments after the last element of a compact JSONC array.
function remove(text, path) {
  let node = findNodeAtLocation(parseTree(text), path)
  if (node.parent.type === 'property') node = node.parent
  const siblings = node.parent.children
  const index = siblings.indexOf(node)
  const previous = siblings[index - 1]
  const scanner = createScanner(text, true)
  scanner.setPosition(previous ? previous.offset + previous.length : node.offset + node.length)
  const edits = [{ offset: node.offset, length: node.length, content: '' }]
  if (scanner.scan() === SyntaxKind.CommaToken) {
    edits.push({ offset: scanner.getTokenOffset(), length: 1, content: '' })
  }
  return applyEdits(text, edits)
}

function edit(agent, original, target, removing) {
  const hook = removing ? null : target
  const bom = original?.startsWith('\uFEFF') ? '\uFEFF' : ''
  let text = original === null ? '{}' : original.slice(bom.length)
  const config = parse(text)
  if (agent === 'antigravity') {
    const current = config.coagent
    const desired = { SessionStart: [hook], Stop: [hook] }
    // Native Antigravity handlers have no statusMessage for identifying ownership.
    // Check the full group shape and the CLI subcommand before replacing it.
    const owned = (item) =>
      item?.type === 'command' &&
      item.timeout === 5 &&
      Object.keys(item).length === 3 &&
      typeof item.command === 'string' &&
      (item.command === target.command || /["']hook["'] ["']antigravity["'] /.test(item.command))
    if (
      current !== undefined &&
      (!isObject(current) ||
        !Object.keys(current).length ||
        Object.keys(current).some((key) => !Object.hasOwn(desired, key)) ||
        !Object.values(current).every((list) => Array.isArray(list) && list.length === 1 && owned(list[0])))
    ) {
      throw new Error('Antigravity 已有不同的 coagent 配置，已保留原文件')
    }
    if (hook && JSON.stringify(current) !== JSON.stringify(desired)) text = put(text, ['coagent'], desired)
    if (!hook && current) text = remove(text, ['coagent'])
  } else {
    if (config.hooks !== undefined && !isObject(config.hooks)) throw new Error('hooks 必须是对象')
    if (
      agent === 'claude' &&
      hook &&
      (config.disableAllHooks === true || config.allowManagedHooksOnly === true)
    ) {
      throw new Error('Claude Code 当前设置禁用了用户钩子，已保留原设置')
    }
    // The DSH patch activates every entry in this dedicated file. Never mount
    // pre-existing commands left by another integration.
    if (
      agent === 'dsh' &&
      (Object.keys(config).some((k) => k !== 'hooks') ||
        Object.keys(config.hooks || {}).some((k) => !events.includes(k)))
    ) {
      throw new Error('DSH 已有不同的同名配置，已保留原文件')
    }
    for (const event of events) {
      const path = ['hooks', event]
      const groups = config.hooks?.[event]
      if (
        groups !== undefined &&
        (!Array.isArray(groups) ||
          !groups.every((group) => Array.isArray(group?.hooks) && group.hooks.every(isObject)))
      ) {
        throw new Error(event + ' 的 hooks 配置不正确，已保留原文件')
      }
      let found = false
      for (let i = (groups?.length || 0) - 1; i >= 0; i--) {
        const group = groups[i]
        const handlers = group.hooks
        for (let j = handlers.length - 1; j >= 0; j--) {
          const current = handlers[j]
          if (current.type !== 'command' || current.statusMessage !== tag) {
            if (agent === 'dsh') throw new Error('DSH 同名配置含其他命令，已保留原文件')
            continue
          }
          const item = [...path, i, 'hooks', j]
          if (hook && !found && !group.matcher) {
            found = true
            if (JSON.stringify(current) !== JSON.stringify(hook)) text = put(text, item, hook)
          } else {
            text = remove(text, handlers.length === 1 ? [...path, i] : item)
            handlers.splice(j, 1)
          }
        }
      }
      if (hook && !found) text = put(text, [...path, -1], { hooks: [hook] })
      if (!hook && groups?.length && !parse(text).hooks[event].length) text = remove(text, path)
    }
    if (
      !hook &&
      config.hooks &&
      text !== original?.slice(bom.length) &&
      !Object.keys(parse(text).hooks).length
    ) {
      text = remove(text, ['hooks'])
    }
  }
  const result = parse(text)
  if (original === null) return hook ? JSON.stringify(result, null, 2) + '\n' : null
  return bom + text
}

function dshPatch(path) {
  return (
    '- insert:\n    - id: coagent-hooks\n      name: ' +
    JSON.stringify(bridge) +
    '\n      config:\n        configPath: ' +
    JSON.stringify(path) +
    '\n'
  )
}

function notice(agent, path) {
  if (agent === 'codex') return '请在 /hooks 或设置中审核并信任 CoAgent 的三个钩子，随后新建会话。'
  if (agent === 'claude') return '请重新打开 Claude Code，在 /hooks 中检查 CoAgent 的三个钩子。'
  if (agent === 'antigravity') return '请新建会话。原生钩子仅在启动时注入摘要，结束事件不含回复正文。'
  return (
    '仅生成独立配置。请按实际配置名和 dsh 版本执行 dsh plugin --profile <配置名> add ' +
    bridge +
    '@<版本>，再以 dsh --profile <配置名> --patch "' +
    join(dirname(path), 'coagent.patch.yml') +
    '" 启动。结束事件不含回复正文。'
  )
}

function manage(agent, home, command, action) {
  const path = location(agent, home)
  const before = read(path)
  const removing = action === 'remove'
  const after = edit(agent, before, handler(agent, command), removing)
  const patch = join(dirname(path), 'coagent.patch.yml')
  const current = agent === 'dsh' ? read(patch) : null
  const desired = agent === 'dsh' && !removing ? dshPatch(path) : null
  if (current !== null && current !== dshPatch(path)) throw new Error('DSH 的同名补丁已被修改，已保留原文件')
  if (action === 'plan') {
    const files = [plannedFile(path, before, after)]
    if (agent === 'dsh') files.push(plannedFile(patch, current, desired))
    return files
  }
  if (action === 'inspect') {
    return { installed: before === after && current === desired, path, notice: notice(agent, path) }
  }
  replace(path, before, after)
  try {
    if (current !== desired) replace(patch, current, desired)
  } catch (error) {
    replace(path, after, before)
    throw error
  }
  return {
    installed: !removing,
    path,
    notice: removing ? '请重新打开客户端以使改动生效。' : notice(agent, path),
  }
}

export function inspect(agent, home, command) {
  try {
    return manage(agent, home, command, 'inspect')
  } catch (error) {
    return { installed: false, path: location(agent, home), invalid: true, notice: error.message }
  }
}
export function install(agent, home, command) {
  return manage(agent, home, command, 'install')
}
export function plan(agent, home, command) {
  return manage(agent, home, command, 'plan')
}
export function uninstall(agent, home, command) {
  return manage(agent, home, command, 'remove')
}

export const hookFiles = { read, replace, parse, put, remove, plannedFile, applyFile }
