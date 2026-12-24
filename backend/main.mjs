import { join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { spawn } from 'node:child_process'
import { Store, agents } from './store.mjs'
import { handleHook } from './hook.mjs'
const [mode = 'open', agent, dbPath, homePath, workspace] = process.argv.slice(2)
const home = resolve(homePath || process.env.COAGENT_HOME || homedir())
const data = resolve(dbPath || process.env.COAGENT_DATA || join(home, '.coagent'))
if (mode === 'hook') {
  // The local desk already selected the context and records this turn.
  if (process.env.COAGENT_DESK_DIRECT === '1') process.exit(0)
  // Hook errors must never block the host's turn. No network or UI dependency.
  let store
  try {
    const chunks = []
    let size = 0
    for await (const chunk of process.stdin) {
      if ((size += chunk.length) > 8 * 1024 * 1024) throw Error('payload too large')
      chunks.push(chunk)
    }
    const input = JSON.parse(
      Buffer.concat(chunks)
        .toString()
        .replace(/^\uFEFF/, '') || '{}',
    )
    store = new Store(data)
    const out = !agents.includes(agent)
      ? (await import('./bridges.mjs')).handleBridge(store, agent, input, workspace)
      : agent === 'cursor'
        ? (await import('./cursor.mjs')).cursorHook(store, agent, input) ||
          (input.hook_event_name === 'beforeSubmitPrompt' ? { continue: true } : undefined)
        : handleHook(store, agent, input)
    if (typeof out === 'string') process.stdout.write(out)
    else if (out || agent === 'codex' || agent === 'dsh') process.stdout.write(JSON.stringify(out || {}))
  } catch {
    /* Empty stdout means no context. */
  } finally {
    store?.close()
  }
} else if (mode === 'mcp') {
  const { runMcp } = await import('./mcp.mjs')
  const store = new Store(data)
  try {
    await runMcp({
      call: (name, args) =>
        store.tx(() => {
          const guided = workspace === '--coagent-guided'
          if (guided && !store.forAgent(agent)?.inject) throw Error('自动检索已关闭')
          const result = store.tool(agent, (!guided && workspace) || process.cwd(), name, args)
          store.run('INSERT OR REPLACE INTO contact(agent,at,evt) VALUES(?,?,?)', agent, Date.now(), 'MCP')
          return result
        }),
    })
  } finally {
    store.close()
  }
} else if (['serve', 'open', 'desktop'].includes(mode)) {
  const { serve } = await import('./server.mjs')
  const app = await serve(data, home)
  console.log(app.url)
  if (mode === 'desktop') {
    process.stdin.on('end', () => app.close())
    process.stdin.resume()
  }
  if (mode === 'open') {
    const [command, args] =
      process.platform === 'win32'
        ? ['rundll32.exe', ['url.dll,FileProtocolHandler', app.url]]
        : [process.platform === 'darwin' ? '/usr/bin/open' : 'xdg-open', [app.url]]
    spawn(command, args, { windowsHide: true, detached: true, stdio: 'ignore' })
      .on('error', () => console.warn('请在浏览器中打开上面的本机地址。'))
      .unref()
  }
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => app.close())
  if (process.platform === 'darwin' && mode === 'open') process.on('SIGHUP', () => app.close())
} else {
  console.error('Usage: coagent open | serve | hook AGENT | mcp AGENT')
  process.exitCode = 2
}
