import { randomUUID } from 'node:crypto'
import {
  accessSync,
  constants,
  readFileSync,
  realpathSync,
  statSync,
  openSync,
  readSync,
  closeSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'
import { parse } from 'jsonc-parser'

function invalid() {
  throw Error('没有收到完整的只读回答，请检查客户端版本或改用项目交接。')
}
function asJson(text) {
  try {
    return JSON.parse(text)
  } catch {
    invalid()
  }
}
function qwenAnswer(text) {
  const raw = asJson(text)
  const last = Array.isArray(raw) ? raw.at(-1) : raw
  if (
    last?.type !== 'result' ||
    last.subtype !== 'success' ||
    last.is_error ||
    typeof last.result !== 'string' ||
    !last.result.trim()
  )
    invalid()
  return last.result.trim()
}

function openCodeAnswer(text) {
  let id,
    step,
    finished = false
  const parts = []
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue
    const event = asJson(line)
    if (!event?.sessionID || (id && event.sessionID !== id) || event.type === 'error') invalid()
    id = event.sessionID
    if (event.type === 'step_start') {
      step = event.part?.messageID
      finished = false
      parts.length = 0
    } else if (event.type === 'text') {
      if (!step || event.part?.messageID !== step || typeof event.part.text !== 'string' || finished)
        invalid()
      parts.push(event.part.text)
    } else if (event.type === 'step_finish') {
      finished = !!step && event.part?.messageID === step && event.part?.reason === 'stop'
    }
  }
  const answer = parts.join('').trim()
  if (!finished || !answer) invalid()
  return answer
}

// V2 changed its permission syntax. Never dispatch to an unidentified bare
// executable or rely on its default agent as an implicit fallback.
function versionedBinary(path) {
  try {
    const file = realpathSync.native(path)
    if (!statSync(file).isFile()) return
    accessSync(file, constants.X_OK)
    // The npm meta-package may contain a shell placeholder named opencode.exe
    // when postinstall did not run. Resolve its platform package in that case.
    if (process.platform === 'win32') {
      const fd = openSync(file, 'r')
      try {
        const prefix = Buffer.alloc(2)
        if (readSync(fd, prefix) !== 2 || prefix.toString() !== 'MZ') return
      } finally {
        closeSync(fd)
      }
    }
    const pkg = JSON.parse(readFileSync(join(dirname(file), '..', 'package.json'), 'utf8'))
    if (
      /^opencode-(?:ai|(?:windows|linux|darwin)-(?:arm64|x64)(?:-baseline)?(?:-musl)?)$/.test(pkg.name) &&
      /^1\.19\.\d+$/.test(pkg.version)
    )
      return file
  } catch {
    // A missing npm manifest cannot establish which permission format it uses.
  }
}
function compatibleProfile(env) {
  if (
    env.OPENCODE_CONFIG ||
    env.OPENCODE_CONFIG_CONTENT ||
    env.OPENCODE_CONFIG_DIR ||
    env.OPENCODE_PERMISSION
  )
    return false
  const home = env.USERPROFILE || env.HOME || homedir()
  const root = join(env.XDG_CONFIG_HOME || join(home, '.config'), 'opencode')
  if (!isAbsolute(root)) return false
  // --pure disables external plugins, but not configured MCP server startup.
  // Route nonstandard setups to the existing client's handoff instead.
  for (const name of ['config.json', 'opencode.json', 'opencode.jsonc']) {
    const file = join(root, name)
    const st = statSync(file, { throwIfNoEntry: false })
    if (!st) continue
    if (!st.isFile() || st.size > 1024 * 1024) return false
    const errors = []
    const settings = parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''), errors, {
      allowTrailingComma: true,
    })
    if (errors.length || !settings || Object.keys(settings.mcp || {}).length) return false
  }
  return true
}
function resolveOpenCode(dir, env = process.env) {
  if (!isAbsolute(dir)) return null
  const bin = process.platform === 'win32' ? 'opencode.exe' : 'opencode'
  const command =
    versionedBinary(join(dir, bin)) ||
    versionedBinary(join(dir, 'node_modules/opencode-ai/bin', bin)) ||
    (process.platform === 'win32' &&
      versionedBinary(join(dir, 'node_modules', 'opencode-windows-' + process.arch, 'bin', bin)))
  if (!command) return null
  try {
    return compatibleProfile(env) ? { command, args: [] } : null
  } catch {
    return null
  }
}

// Use a per-process name so pre-existing agent-level grants cannot merge
// into the restricted profile. V1 starts with the user's global permissions.
const reviewer = 'coagent-review-' + randomUUID()
const permission = { '*': 'deny', read: 'allow', glob: 'allow', grep: 'allow' }
export const extraCli = {
  qwen: {
    bins: ['qwen'],
    modules: ['node_modules/@qwen-code/qwen-code/cli-entry.js'],
    // https://qwenlm.github.io/qwen-code-docs/en/users/features/headless/
    // Safe mode removes custom hooks, but built-in tools are still advertised.
    // A zero budget blocks execution even if the model requests a tool.
    args: [
      '--safe-mode',
      '--approval-mode',
      'plan',
      '--max-tool-calls',
      '0',
      '--output-format',
      'json',
      '-p',
      '请仅根据输入中的项目资料回答，不调用工具。',
    ],
    env: {
      QWEN_CODE_RELAUNCH_ARGS: '',
      QWEN_CODE_DISABLE_AUTO_UPDATE: 'true',
      QWEN_CODE_TELEMETRY_ENABLED: 'false',
    },
    parse: qwenAnswer,
  },
  opencode: {
    bins: ['opencode'],
    modules: [],
    resolve: resolveOpenCode,
    args: ['--pure', 'run', '--agent', reviewer, '--format', 'json'],
    env: {
      OPENCODE_DB: ':memory:',
      OPENCODE_PURE: 'true',
      OPENCODE_DISABLE_PROJECT_CONFIG: 'true',
      OPENCODE_DISABLE_AUTOUPDATE: 'true',
      OPENCODE_DISABLE_MODELS_FETCH: 'true',
      OPENCODE_DISABLE_DEFAULT_PLUGINS: 'true',
      OPENCODE_DISABLE_EXTERNAL_SKILLS: 'true',
      OPENCODE_DISABLE_CLAUDE_CODE: 'true',
      OPENCODE_DISABLE_LSP_DOWNLOAD: 'true',
      OPENCODE_AUTO_SHARE: 'false',
      OPENCODE_PERMISSION: JSON.stringify({ '*': 'deny' }),
      OPENCODE_CONFIG_CONTENT: JSON.stringify({
        share: 'disabled',
        permission: 'deny',
        agent: { [reviewer]: { mode: 'primary', permission } },
      }),
    },
    parse: openCodeAnswer,
  },
}
