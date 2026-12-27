import { readdirSync, statSync } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { historyRoots } from './history.mjs'
import { openCodeRoots } from './opencode.mjs'
import { cliDirectories, cliModules } from './runner.mjs'

// Evidence of a local client, not permission to start it. Only inspect names
// and file types. No command execution, setting values or transcript reads.
const programs = {
  codex: ['OpenAI/Codex/Codex.exe', 'Codex/Codex.exe'],
  antigravity: ['Antigravity/Antigravity.exe', 'Antigravity IDE/Antigravity IDE.exe'],
  dsh: ['DeepSeek Harness/DeepSeek Harness.exe'],
  cursor: ['cursor/Cursor.exe'],
  opencode: ['OpenCode/OpenCode.exe'],
  kiro: ['Kiro/Kiro.exe'],
  trae: ['Trae CN/Trae CN.exe', 'Trae/Trae.exe'],
  codebuddy: ['CodeBuddy/CodeBuddy.exe'],
  devin: ['Windsurf/Windsurf.exe', 'Devin/Devin.exe'],
  zed: ['Zed/Zed.exe', 'Zed/bin/zed.exe'],
  goose: ['goose/goose.exe'],
}

// A .app directory with package metadata is desktop evidence only. It
// does not establish that the agent has a CLI or is signed in.
const macApps = {
  codex: ['Codex'],
  antigravity: ['Antigravity', 'Antigravity IDE'],
  dsh: ['DeepSeek Harness'],
  cursor: ['Cursor'],
  opencode: ['OpenCode'],
  kiro: ['Kiro'],
  trae: ['Trae', 'Trae CN'],
  codebuddy: ['CodeBuddy'],
  devin: ['Windsurf', 'Devin'],
  zed: ['Zed'],
  goose: ['Goose'],
}

const profiles = {
  claude: ['.claude.json', '.claude/settings.json'],
  dsh: ['.dsh/profiles'],
  cursor: ['.cursor/extensions', 'AppData/Roaming/Cursor/User'],
  antigravity: ['AppData/Roaming/Antigravity/User'],
  copilot: ['.copilot/config.json'],
  kiro: ['AppData/Roaming/Kiro/User'],
  kimi: ['.kimi/config.toml'],
  codebuddy: ['AppData/Roaming/CodeBuddy/User'],
  devin: ['AppData/Roaming/Windsurf/User', '.codeium/windsurf'],
  opencode: ['AppData/Roaming/ai.opencode.desktop'],
  cline: [
    'AppData/Roaming/Code/User/globalStorage/saoudrizwan.claude-dev',
    'AppData/Roaming/Code - Insiders/User/globalStorage/saoudrizwan.claude-dev',
  ],
}

// Respect the same configuration overrides as the connection adapters.
const overrides = {
  qwen: 'QWEN_HOME',
  copilot: 'COPILOT_HOME',
  kimi: 'KIMI_CODE_HOME',
  vibe: 'VIBE_HOME',
  cline: 'CLINE_DIR',
}

function local(path) {
  return typeof path === 'string' && isAbsolute(path) && !/^[\\/]{2}/.test(path)
}
const folders = (entries) => entries.filter((e) => e.isDirectory()).map((e) => e.name)
const files = (paths) => ({ paths: paths.filter(local), directory: false })
const folder = (path) => ({ paths: [path].filter(local), directory: true })
const matches = (entry, directory) => (directory ? entry?.isDirectory() : entry?.isFile())

// The synchronous API and background scanner share the same ordered probes.
// A broken or inaccessible path counts as missing without suppressing others.
function probeSync({ list, paths, directory }) {
  if (list) {
    try {
      return folders(readdirSync(list, { withFileTypes: true }))
    } catch {
      return []
    }
  }
  return paths.some((path) => {
    try {
      return matches(statSync(path, { throwIfNoEntry: false }), directory)
    } catch {
      return false
    }
  })
}
async function probeAsync({ list, paths, directory }) {
  if (list) return readdir(list, { withFileTypes: true }).then(folders, () => [])
  // Bound pending I/O on machines with many PATH entries. The local server
  // can keep processing messages and folder selections between probes.
  for (let i = 0; i < paths.length; i += 24) {
    const entries = await Promise.all(paths.slice(i, i + 24).map((path) => stat(path).catch(() => null)))
    if (entries.some((entry) => matches(entry, directory))) return true
  }
  return false
}

// https://code.visualstudio.com/docs/configure/extensions/extension-marketplace
const extensionIds = {
  'github.copilot': 'copilot',
  'github.copilot-chat': 'copilot',
  'saoudrizwan.claude-dev': 'cline',
  'anthropic.claude-code': 'claude',
  'openai.chatgpt': 'codex',
}
function* extensions(home, env, roaming, programDirs) {
  const found = new Set()
  const dirs = [
    env.VSCODE_EXTENSIONS,
    ...['.vscode', '.vscode-insiders', '.cursor'].map((name) => join(home, name, 'extensions')),
  ]
  for (const dir of new Set(dirs.filter(local))) {
    for (const name of yield { list: dir }) {
      const key = name.toLowerCase().replace(/-\d+\.\d+\.\d+(?:[-+][a-z0-9.-]+)?$/, '')
      if (Object.hasOwn(extensionIds, key)) found.add(extensionIds[key])
    }
  }
  // https://support.jetbrains.com/hc/en-us/articles/40251199730322
  // The IDE by itself is not evidence of an installed AI Assistant.
  for (const base of [roaming, ...programDirs]) {
    const jetbrains = join(base, 'JetBrains')
    if (!local(jetbrains)) continue
    for (const name of yield { list: jetbrains })
      if (yield folder(join(jetbrains, name, 'plugins/ml-llm'))) return found.add('jetbrains')
  }
  return found
}

function* probes(home, clients, platform = process.platform) {
  // A supplied alternate profile (tests and portable setups) must not inherit
  // launchers or extension installations belonging to the host account.
  const env = home === homedir() ? process.env : {}
  const mac = platform === 'darwin'
  const macRoots = mac ? [join(home, 'Applications')] : []
  if (mac && home === homedir()) macRoots.push('/Applications')
  const roaming = local(env.APPDATA)
    ? env.APPDATA
    : join(home, mac ? 'Library/Application Support' : 'AppData/Roaming')
  const app = local(env.LOCALAPPDATA) ? env.LOCALAPPDATA : join(home, 'AppData/Local')
  const resolve = (path) =>
    path.startsWith('AppData/Roaming/')
      ? join(roaming, path.slice(16))
      : path.startsWith('AppData/Local/')
        ? join(app, path.slice(14))
        : join(home, path)
  const programDirs = []
  for (const dir of new Set(
    [join(app, 'Programs'), env.ProgramFiles, env['ProgramFiles(x86)']].filter(local),
  ))
    if (yield folder(dir)) programDirs.push(dir)
  const bins = new Map()
  const plugins = yield* extensions(home, env, roaming, programDirs)
  const suffixes =
    platform === 'win32' ? ['.exe', '.cmd', '.ps1', '.bat', ''] : ['', '.exe', '.cmd', '.ps1', '.bat']
  function* evidence(c) {
    const { id } = c
    // A bare dsh binary can be an unrelated distributed shell. Look for
    // DeepSeek's npm entry point, its desktop app or a Harness profile.
    const names = id === 'dsh' ? [] : c.bin || [id === 'antigravity' ? 'agy' : id]
    const dirs = []
    for (const dir of cliDirectories(id, env, { home, app, roaming })) {
      if (!bins.has(dir)) bins.set(dir, yield folder(dir))
      if (bins.get(dir)) dirs.push(dir)
    }
    // npm's launch wrappers can be missing even when its supported JS entry
    // exists. A wrapper alone remains evidence, never an executable target.
    const entries =
      id === 'dsh' ? ['node_modules/@deepseek-ai/dsh/lib/bin.js'] : platform === 'win32' ? cliModules(id) : []
    const commands = [...entries, ...names.flatMap((name) => suffixes.map((ext) => name + ext))]
    if (yield files(dirs.flatMap((dir) => commands.map((command) => join(dir, command))))) return 'cli'
    const desktop = programDirs.flatMap((dir) => (programs[id] || []).map((path) => join(dir, path)))
    for (const dir of macRoots)
      for (const name of macApps[id] || []) desktop.push(join(dir, name + '.app/Contents/Info.plist'))
    if (yield files(desktop)) return 'desktop'
    if (plugins.has(id)) return 'extension'
    const markers = [...(c.dirs || []), ...(profiles[id] || [])].map(resolve)
    if (overrides[id] && local(env[overrides[id]])) markers.push(env[overrides[id]])
    if (id === 'amp' && local(env.XDG_CONFIG_HOME))
      markers.push(join(env.XDG_CONFIG_HOME, 'amp/settings.json'))
    if (id === 'claude' && local(env.CLAUDE_CONFIG_DIR))
      markers.push(join(env.CLAUDE_CONFIG_DIR, 'settings.json'))
    if (id === 'dsh' && local(env.DSH_HOME)) markers.push(join(env.DSH_HOME, 'profiles'))
    try {
      markers.push(...(id === 'opencode' ? openCodeRoots(home) : historyRoots(id, home)))
    } catch {
      // Invalid configuration is surfaced separately on the connection page.
    }
    for (const path of new Set(markers))
      if (yield /\.(?:json|yaml|toml|db)$/i.test(path) ? files([path]) : folder(path)) return 'profile'
    return null
  }
  const result = new Map()
  for (const c of clients) result.set(c.id, yield* evidence(c))
  return result
}
export function discoverClients(home, clients, platform) {
  const scan = probes(home, clients, platform)
  let step = scan.next()
  while (!step.done) step = scan.next(probeSync(step.value))
  return step.value
}
export async function discoverClientsAsync(home, clients, platform) {
  const scan = probes(home, clients, platform)
  let step = scan.next()
  while (!step.done) step = scan.next(await probeAsync(step.value))
  return step.value
}
