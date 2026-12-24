import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { discoverClients } from '../backend/discovery.mjs'
import { createPicker } from '../backend/picker.mjs'

test('macOS launcher resolves its own directory and preserves spaces and quotes', (t) => {
  const shell = process.platform === 'win32' ? 'C:/Program Files/Git/bin/sh.exe' : '/bin/sh'
  if (!existsSync(shell)) return t.skip('No POSIX shell installed')
  const root = mkdtempSync(join(tmpdir(), "coagent 中文 user's files "))
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 4 }))
  const launcher = join(root, 'CoAgent.command')
  copyFileSync(join(import.meta.dirname, '../scripts/CoAgent.command'), launcher)
  mkdirSync(join(root, 'bin'))
  writeFileSync(
    join(root, 'bin', 'node'),
    `#!/bin/sh
set -eu
test "$#" -eq 3
test "$1" = "--disable-warning=ExperimentalWarning"
test "$2" = "$PWD/backend/main.mjs"
test "$3" = "open"
echo launch-ok
`,
    { mode: 0o700 },
  )
  const result = execFileSync(shell, [launcher.replaceAll('\\', '/')], {
    cwd: tmpdir(),
    encoding: 'utf8',
    timeout: 10000,
    windowsHide: true,
  })
  assert.match(result, /launch-ok/)
})

test('macOS discovery recognizes local app bundles, library profiles, plugins and native executables', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'coagent mac 中文 '))
  t.after(() => rmSync(home, { recursive: true, force: true, maxRetries: 4 }))
  const clients = ['claude', 'codex', 'cursor', 'opencode', 'kiro', 'antigravity', 'jetbrains'].map((id) => ({
    id,
  }))
  const detect = () => Object.fromEntries(discoverClients(home, clients, 'darwin'))
  assert.ok(Object.values(detect()).every((value) => !value))
  assert.deepEqual(readdirSync(home), [])
  for (const rel of [
    'Applications/Claude.app/Contents/Info.plist', // does not imply Claude Code
    'Applications/Codex.app/Contents/Info.plist',
    'Applications/Antigravity IDE.app/Contents/Info.plist',
    'Applications/Kiro.app/Contents/Info.plist',
    '.kiro/bin/kiro',
    'Applications/OpenCode.app/dummy',
    'Library/Application Support/JetBrains/Idea2026.1/plugins/ml-llm/marker',
    'Library/Application Support/Cursor/User/settings.json',
  ]) {
    const file = join(home, rel)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, 'unparseable')
  }
  assert.deepEqual(detect(), {
    claude: null,
    codex: 'desktop',
    cursor: 'profile',
    opencode: null,
    kiro: 'cli',
    antigravity: 'desktop',
    jetbrains: 'extension',
  })
})

test('macOS folder picker accepts literal POSIX paths, handles cancel and rejects malformed results', async () => {
  const calls = []
  const picker = createPicker({
    platform: 'darwin',
    run(exe, args, options, finish) {
      calls.push({ exe, args, options, finish })
      return { kill: () => finish(Error('cancelled')) }
    },
  })
  const project = "/Users/Test/User's 工作区 & (My Project)/"
  const request = picker.pickFolder()
  const [call] = calls
  assert.equal(call.exe, '/usr/bin/osascript')
  assert.equal(call.args[0], '-e')
  assert.match(call.args[1], /choose folder/)
  assert.equal(call.options.cwd, '/usr/bin')
  assert.ok(!call.options.shell)
  await assert.rejects(picker.pickFolder(), /已打开/)
  call.finish(null, project + '\n')
  assert.equal(await request, project)
  const cancel = picker.pickFolder()
  calls.at(-1).finish(null, '\n')
  assert.equal(await cancel, '')
  for (const value of ['../relative', '/one\n/two', '/path\0']) {
    const invalid = picker.pickFolder()
    calls.at(-1).finish(null, value)
    await assert.rejects(invalid, /手动填写/)
  }
  const closing = picker.pickFolder()
  picker.closePicker()
  assert.equal(await closing, '')
})
