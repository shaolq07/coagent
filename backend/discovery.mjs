import { readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, isAbsolute, join } from 'node:path'
import { historyRoots } from './history.mjs'
import { openCodeRoots } from './opencode.mjs'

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
const cliDirs = {
  antigravity: ['AppData/Local/agy/bin'],
  codex: ['AppData/Local/Programs/OpenAI/Codex/bin'],
  opencode: ['.opencode/bin'],
  amp: ['.amp/bin'],
  kiro: ['.kiro/bin'],
  cursor: ['.cursor/bin'],
}

function local(path) {
  return typeof path === 'string' && isAbsolute(path) && !/^[\\/]{2}/.test(path)
}
function stat(path) {
  if (!local(path)) return
  try {
    return statSync(path, { throwIfNoEntry: false })
  } catch {
    // A broken or inaccessible path must not block the first launch.
  }
}
function directories(parent) {
  if (!local(parent)) return []
  try {
    return readdirSync(parent, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
  } catch {
    return []
  }
}
const file = (path) => stat(path)?.isFile()
const folder = (path) => stat(path)?.isDirectory()

// https://code.visualstudio.com/docs/configure/extensions/extension-marketplace
const extensionIds = {
  'github.copilot': 'copilot',
  'github.copilot-chat': 'copilot',
  'saoudrizwan.claude-dev': 'cline',
  'anthropic.claude-code': 'claude',
  'openai.chatgpt': 'codex',
}
function extensions(home, env, roaming, programDirs) {
  const found = new Set()
  const dirs = [
    env.VSCODE_EXTENSIONS,
    ...['.vscode', '.vscode-insiders', '.cursor'].map((name) => join(home, name, 'extensions')),
  ]
  for (const dir of dirs) {
    for (const name of directories(dir)) {
      const key = name.toLowerCase().replace(/-\d+\.\d+\.\d+(?:[-+][a-z0-9.-]+)?$/, '')
      if (Object.hasOwn(extensionIds, key)) found.add(extensionIds[key])
    }
  }
  // https://support.jetbrains.com/hc/en-us/articles/40251199730322
  // The IDE by itself is not evidence of an installed AI Assistant.
  for (const base of [roaming, ...programDirs]) {
    const jetbrains = join(base, 'JetBrains')
    if (directories(jetbrains).some((name) => folder(join(jetbrains, name, 'plugins/ml-llm')))) {
      found.add('jetbrains')
      break
    }
  }
  return found
}

export function discoverClients(home, clients, platform = process.platform) {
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
  const programDirs = [
    ...new Set([join(app, 'Programs'), env.ProgramFiles, env['ProgramFiles(x86)']].filter(local)),
  ].filter(folder)
  const paths = new Set([
    ...(env.PATH || env.Path || '').split(delimiter).map((s) => s.trim().replace(/^"(.+)"$/, '$1')),
    join(roaming, 'npm'),
    join(app, 'Microsoft/WinGet/Links'),
    join(app, 'Microsoft/WindowsApps'),
    ...['.local/bin', '.bun/bin', '.npm-global/bin', 'scoop/shims', '.cargo/bin'].map(resolve),
  ])
  const bins = [...paths].filter(folder)
  const plugins = extensions(home, env, roaming, programDirs)
  const suffixes =
    platform === 'win32' ? ['.exe', '.cmd', '.ps1', '.bat', ''] : ['', '.exe', '.cmd', '.ps1', '.bat']
  function evidence(c) {
    const { id } = c
    // A bare dsh binary can be an unrelated distributed shell. Look for
    // DeepSeek's npm entry point, its desktop app or a Harness profile.
    const names = id === 'dsh' ? [] : c.bin || [id === 'antigravity' ? 'agy' : id]
    const dirs = [...(cliDirs[id] || []).map(resolve), ...bins]
    if (id === 'dsh' && dirs.some((dir) => file(join(dir, 'node_modules/@deepseek-ai/dsh/lib/bin.js'))))
      return 'cli'
    if (
      names.length &&
      dirs.some((dir) => names.some((name) => suffixes.some((ext) => file(join(dir, name + ext)))))
    )
      return 'cli'
    if (programs[id]?.some((path) => programDirs.some((dir) => file(join(dir, path))))) return 'desktop'
    if (
      mac &&
      macApps[id]?.some((name) => macRoots.some((dir) => file(join(dir, name + '.app/Contents/Info.plist'))))
    )
      return 'desktop'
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
    if (markers.some((path) => (/\.(?:json|yaml|toml|db)$/i.test(path) ? file(path) : folder(path))))
      return 'profile'
    return null
  }
  return new Map(clients.map((c) => [c.id, evidence(c)]))
}
