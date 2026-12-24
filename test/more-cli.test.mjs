import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runCli } from '../backend/runner.mjs'
import { moreCli } from '../backend/more-cli.mjs'

test('read-only launchers explicitly limit tools instead of relying on noninteractive defaults', () => {
  const { dsh, copilot, qoder, vibe } = moreCli
  assert.deepEqual(dsh.args, [
    '--profile',
    'headless',
    '--permission-mode',
    'read-only',
    '--approval-policy',
    'never',
    '-',
  ])
  assert.ok(copilot.args.includes('--available-tools=view,grep,glob'))
  assert.ok(copilot.args.includes('--deny-tool=write,shell'))
  assert.ok(copilot.args.includes('--disable-builtin-mcps'))
  assert.ok(copilot.args.includes('--silent'))
  assert.ok(qoder.args.includes('--strict-mcp-config'))
  assert.ok(qoder.args.includes('--tools=Read,Grep,Glob'))
  assert.ok(qoder.args.includes('--no-session-persistence'))
  assert.equal(qoder.args[qoder.args.indexOf('--permission-mode') + 1], 'dont_ask')
  assert.deepEqual(
    vibe.args.flatMap((s, i) => (s === '--enabled-tools' ? [vibe.args[i + 1]] : [])),
    ['read_file', 'grep'],
  )
  assert.equal(vibe.args[vibe.args.indexOf('--approval-policy') + 1], 'ask')
  assert.equal(vibe.args.at(-1), '-p')
})

test('each more-cli preset passes Unicode and quoted prompts untouched on stdin and separates diagnostics', async () => {
  const input = '复核中文\n"not an option" --unknown & | ; < >'
  const mock = `
    const prompt = require('node:fs').readFileSync(0, 'utf8')
    process.stderr.write('internal log')
    process.stdout.write(JSON.stringify({ args: process.argv.slice(1), prompt, direct:process.env.COAGENT_DESK_DIRECT })+'\\n')
  `
  for (const [id, spec] of Object.entries(moreCli)) {
    assert.doesNotMatch(spec.args.join(' '), /--(auto-approve|yolo|allow-all|dangerously-skip)/)
    const { done } = runCli({
      agent: id,
      command: { command: process.execPath, args: ['-e', mock, '--'] },
      prompt: input,
      cwd: process.cwd(),
      env: { SystemRoot: process.env.SystemRoot },
    })
    const result = JSON.parse(await done)
    if (id === 'dsh') {
      const [flag, path] = result.args.splice(2, 2)
      assert.equal(flag, '--patch')
      assert.match(path, /[\\/]coagent\.yml$/)
    }
    assert.deepEqual(result, { args: spec.args, prompt: input, direct: '1' }, id)
    assert.throws(() => spec.parse(' \r\n'))
  }
})
