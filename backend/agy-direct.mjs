import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// https://antigravity.google/docs/settings/?tab=cli
// agy loads .agents/{hooks.json,mcp_config.json,plugins/} separately from
// --settings. Give it the shared context on stdin in a fresh, empty folder.
// Preserve the CLI's normal user profile for its own sign-in and model choice.
async function workspace(command, env, signal) {
  const cwd = mkdtempSync(join(tmpdir(), 'coagent-agy-'))
  function cleanup() {
    try {
      rmSync(cwd, { recursive: true, force: true, maxRetries: 2 })
    } catch {
      // A locked temporary directory must not discard a finished reply.
    }
  }
  // agy 1.5.29 can enter interactive authentication even in stream mode.
  // Check the exit code only. Never run a prompt or initiate login on failure.
  const status = await new Promise((resolve) => {
    if (signal?.aborted) return resolve(null)
    const probe = spawn(command.command, [...command.args, 'login', '--status'], {
      cwd,
      env,
      stdio: 'ignore',
      windowsHide: true,
      shell: false,
      timeout: 12000,
      signal,
    })
    let failed = false
    probe.once('error', () => {
      failed = true
    })
    probe.once('close', (code) => resolve(failed || probe.killed ? null : code))
  }).catch(() => null)
  if (signal?.aborted) return { cwd, cleanup, error: '任务已停止。' }
  if (status === 0) return { cwd, cleanup }
  const error =
    status === 1
      ? 'Antigravity CLI 没有可复用的登录状态，未发送任务。'
      : '无法核对 Antigravity CLI 登录状态，未发送任务。请检查 agy 版本。'
  return { cwd, cleanup, error }
}

// Deny takes priority over user grants. Never retry with less restrictive flags.
// https://antigravity.google/docs/permissions/?tab=cli
const settings = {
  agentMode: '',
  toolPermission: 'strict',
  allowNonWorkspaceAccess: false,
  permissions: {
    deny: ['command(*)', 'read_file(*)', 'write_file(*)', 'mcp(*)', 'read_url(*)', 'execute_url(*)'],
  },
}

// https://antigravity.google/docs/cli/headless/
// A single user event plus EOF requests one turn. Do not expose tool output,
// intermediate reasoning or a partial response on a failed/canceled turn.
function parse(text) {
  let result
  for (const row of text.split('\n')) {
    if (!row.trim()) continue
    const message = JSON.parse(row)
    if (message?.event !== 'result') continue
    if (result || message.result?.status !== 'SUCCESS' || message.result.error)
      throw Error('Antigravity 未完成本次回答')
    result = message.result
  }
  if (typeof result?.response !== 'string' || !result.response.trim()) throw Error('Antigravity 未返回回答')
  return result.response.trim()
}

export const agyCli = {
  antigravity: {
    bins: ['agy'],
    locations: (env) => (env.LOCALAPPDATA ? [join(env.LOCALAPPDATA, 'agy/bin/agy.exe')] : []),
    workspace,
    args: [
      '--disable-slash-commands',
      '--settings',
      JSON.stringify(settings),
      '--input-format',
      'stream-json',
      '--output-format',
      'stream-json',
    ],
    authRequired: /authentication required|login required/i,
    encode: (content) => JSON.stringify({ event: 'user', message: { content } }) + '\n',
    parse,
  },
}
