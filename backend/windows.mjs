import { dirname, join } from 'node:path'

// A source checkout must never run helpers from a project folder, PATH or
// the data directory. Only the bundled entry point next to its own Node
// runtime can use the Windows launcher.
const root = dirname(import.meta.dirname)
export const launcher =
  process.platform === 'win32' &&
  import.meta.filename === join(root, 'backend', 'main.mjs') &&
  process.execPath.toLowerCase() === join(root, 'node.exe').toLowerCase()
    ? join(root, 'CoAgent.exe')
    : null
