import {
  accessSync,
  constants,
  mkdtempSync,
  readFileSync,
  rmdirSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'

const win = process.platform === 'win32'
const permissions = ['--permission-mode', 'read-only', '--approval-policy', 'never']
export const dshArgs = ['--profile', 'headless', ...permissions, '-']

function file(path, mode = constants.R_OK) {
  try {
    accessSync(path, mode)
    return statSync(path).isFile()
  } catch {
    return false
  }
}

function launcher(path) {
  try {
    const info = statSync(path)
    if (info.isFile() && info.size <= 256 * 1024) return readFileSync(path, 'utf8')
  } catch {}
  return ''
}

// Match the official Windows command template, even when the user never
// registered dsh.cmd on PATH. Never run a batch file or execute its contents.
// https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/desktop/README.md#bundled-command-runtime
function desktop(root) {
  const resources = join(root, 'resources')
  const script = launcher(join(resources, 'runtime/cli/bin/dsh.cmd'))
  if (!script.includes('ELECTRON_RUN_AS_NODE=1') || !script.includes('dsh-desktop-host\\lib\\cli.js'))
    return null
  const command = join(root, 'DeepSeek Harness.exe')
  const archive = join(resources, 'app.asar')
  if (!file(command, constants.X_OK) || !file(archive)) return null
  return {
    command,
    args: ['--expose-internals', join(archive, 'dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js')],
    env: { ELECTRON_RUN_AS_NODE: '1' },
    desktop: true,
  }
}

export function findDshDesktop(env = process.env) {
  if (!win) return null
  for (const base of [env.LOCALAPPDATA, env.ProgramFiles, env['ProgramFiles(x86)']]) {
    if (!base || !isAbsolute(base)) continue
    const root = base === env.LOCALAPPDATA ? join(base, 'Programs') : base
    const match = desktop(join(root, 'DeepSeek Harness'))
    if (match) return match
  }
  return null
}

// "dsh" can also be a distributed shell. Only recognize DeepSeek launchers.
export function resolveDshCli(dir, env = process.env) {
  if (!isAbsolute(dir)) return null
  if (win && /[\\/]resources[\\/]runtime[\\/]cli[\\/]bin[\\/]?$/i.test(dir))
    return desktop(resolve(dir, '../../../..'))

  const entry = join(dir, 'node_modules/@deepseek-ai/dsh/lib/bin.js')
  if (file(entry)) return { command: process.execPath, args: [entry] }

  const command = join(dir, win ? 'dsh.exe' : 'dsh')
  if (!file(command, constants.X_OK)) return null
  const source = launcher(command)
  if (
    (!win && source.includes('@deepseek-ai/dsh')) ||
    (env.DSH_HOME && source.includes('deepseek_harness_runtime'))
  )
    return { command, args: [] }
  return null
}

// Headless ignores Desktop credentials by default. DSH itself resolves the
// managed store when the first three rows are enabled. No credentials cross
// this boundary. DSH's "never" *denies* escalation without asking.
// https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/bundle/headless/README.md#credentials
const disabled = [
  'tool-bash',
  'tool-pwsh',
  'tool-jobs',
  'tool-web',
  'tool-skill',
  'tool-plugin-manager',
  'tool-subagent',
  'tool-subagent-fork',
  'tool-subagent-control',
  'tool-subagent-list-agents',
  'tool-agent-team',
  'tool-working-directory',
  'tool-workflow',
  'tool-todo',
  'tool-goal',
  'plan-mode',
  'mcp-resources',
  'session-title-llm',
]

const overlay = `- id: credentials
  disabled: false
- id: authorization
  disabled: false
- id: deepseek-account
  disabled: false
- id: permission
  config:
    defaultPreset: read-only
    presets:
      read-only:
        sandbox: read-only
        approval: never
- id: approval
  config:
    policy: never
- id: sandbox-policy
  config:
    mode: read-only
    workspaceRoot: !!js process.env.COAGENT_DSH_WORKSPACE
- id: fs-sandbox
  config:
    cwd: !!js process.env.COAGENT_DSH_WORKSPACE
- id: tool-fs
  config:
    read: true
    readImage: true
    write: false
    edit: false
${disabled.map((id) => `- id: ${id}\n  disabled: true\n`).join('')}`

const account = `- id: agent-default-model
  config:
    provider: deepseek-account
    model: deepseek-flash
`

// Only a local preflight failure for the built-in API-key route may switch
// to the same vendor's saved account. Never retry network or provider errors.
export function shouldRetryDshAccount(command, detail, env = process.env) {
  return (
    !!command.desktop &&
    !command.dshAccount &&
    !env.DEEPSEEK_BASE_URL &&
    /^dsh: MISSING_CREDENTIAL: llm-deepseek: no API key for provider route "deepseek-official"; store DEEPSEEK_API_KEY\b[^\r\n]*$/.test(
      detail.trim(),
    )
  )
}

export function prepareDshDirect(command, env, cwd) {
  if (env.DSH_HOME && !isAbsolute(env.DSH_HOME))
    return { error: '请将 DSH_HOME 设为绝对路径，避免读取错误的 DeepSeek Harness 配置。' }
  if (!isAbsolute(cwd) || !statSync(cwd, { throwIfNoEntry: false })?.isDirectory())
    return { error: '项目目录不可用，请重新选择。' }

  // The CLI loads .env from its invocation directory. Keep that directory
  // empty and let the filesystem provider bind the selected project instead.
  const dir = mkdtempSync(join(tmpdir(), 'coagent-dsh-'))
  const patch = join(dir, 'coagent.yml')
  function cleanup() {
    try {
      unlinkSync(patch)
    } catch {}
    try {
      rmdirSync(dir)
    } catch {}
  }
  try {
    writeFileSync(patch, overlay + (command.dshAccount ? account : ''), { flag: 'wx', mode: 0o600 })
  } catch (error) {
    cleanup()
    throw error
  }
  // Desktop 0.2.1-rc.5 has no permission flags. The overlay pins its policy
  // and removes mutation tools. A rejected flag never triggers an unsafe retry.
  const flags = command.desktop ? [] : permissions
  return {
    args: [...command.args, '--profile', 'headless', '--patch', patch, ...flags, '-'],
    env: {
      ...command.env,
      COAGENT_DSH_WORKSPACE: cwd,
      DSH_PERMISSION_MODE: 'read-only',
      DSH_TOOLS_MODE: 'native',
    },
    cwd: dir,
    cleanup,
  }
}
