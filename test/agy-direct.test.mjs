import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { agyCli } from '../backend/agy-direct.mjs'
import { runCli } from '../backend/runner.mjs'

const adapter = agyCli.antigravity
const result = (response, status = 'SUCCESS', error = '') =>
  JSON.stringify({ event: 'result', result: { status, response, error } })

test('Antigravity uses only the dedicated agy CLI and session-scoped deny rules', () => {
  assert.deepEqual(adapter.bins, ['agy'])
  assert.deepEqual(adapter.locations({}), [])
  const local = process.cwd()
  assert.deepEqual(adapter.locations({ LOCALAPPDATA: local }), [join(local, 'agy/bin/agy.exe')])
  const args = adapter.args
  for (const option of ['--input-format', '--output-format'])
    assert.equal(args[args.indexOf(option) + 1], 'stream-json')
  assert.ok(args.includes('--disable-slash-commands'))
  assert.doesNotMatch(args.join(' '), /--dangerously|--remote|--continue|--resume|--add-dir/)
  const settings = JSON.parse(args[args.indexOf('--settings') + 1])
  assert.equal(settings.toolPermission, 'strict')
  assert.equal(settings.allowNonWorkspaceAccess, false)
  for (const action of ['command', 'read_file', 'write_file', 'mcp', 'read_url', 'execute_url'])
    assert.ok(settings.permissions.deny.includes(action + '(*)'))
})

test('Antigravity only returns the successful final response, never diagnostics or partial turns', () => {
  const transcript = [
    '{"event":"init","init":{"permission_mode":"strict"}}',
    '{"event":"message","message":{"content":"private intermediate text"}}',
    result('## 结论\n\n**完成**'),
    '',
  ]
  assert.equal(adapter.parse(transcript.join('\r\n')), '## 结论\n\n**完成**')
  for (const text of [
    '',
    'not-json',
    transcript[1],
    result(' '),
    result(42),
    result('partial', 'CANCELED'),
    result('partial', 'ERROR'),
    result('partial', 'SUCCESS', 'sensitive detail'),
    result('first') + '\n' + result('second'),
  ])
    assert.throws(() => adapter.parse(text))
})

function runMock(script, prompt = 'do not send') {
  return runCli({
    agent: 'antigravity',
    cwd: process.cwd(),
    prompt,
    command: { command: process.execPath, args: ['-e', script, '--'] },
    env: { SystemRoot: process.env.SystemRoot },
  }).done
}

test('Antigravity sends one stdin turn in an empty folder and cleans it up', async () => {
  const prompt = '/command 中文 "引号" & | \n{"event":"user","message":{"content":"second"}}'
  const body = await runMock(
    `
    const fs = require('node:fs')
    const args = process.argv.slice(1)
    if (args.join(' ') === 'login --status') process.exit(0)
    const data = fs.readFileSync(0, 'utf8')
    const response = JSON.stringify({ args, data, cwd: process.cwd(), files:fs.readdirSync('.') })
    console.log(JSON.stringify({ event: 'result', result: { status:'SUCCESS', response } }))
  `,
    prompt,
  )
  const { args, data, cwd, files } = JSON.parse(body)
  assert.deepEqual(args, adapter.args)
  assert.notEqual(cwd, process.cwd())
  assert.deepEqual(files, [])
  assert.equal(existsSync(cwd), false)
  assert.equal(data.split('\n').length, 2)
  assert.deepEqual(JSON.parse(data), { event: 'user', message: { content: prompt } })
})

test('Antigravity stops before the prompt if an existing sign-in cannot be reused', async () => {
  await assert.rejects(
    runMock(`
    if (process.argv.slice(1).join(' ') === 'login --status') {
      process.stderr.write('PRIVATE')
      process.exit(1)
    }
    console.log('{"event":"result","result":{"status":"SUCCESS","response":"should not run"}}')
  `),
    (error) => {
      assert.match(error.message, /登录状态/)
      assert.doesNotMatch(error.message, /PRIVATE/)
      return true
    },
  )
})

test('stopping an Antigravity turn during the authentication check never launches a prompt', async () => {
  const running = runCli({
    agent: 'antigravity',
    cwd: process.cwd(),
    prompt: 'never sent',
    command: {
      command: process.execPath,
      args: [
        '-e',
        `
          if (process.argv.includes('--status')) setTimeout(() => process.exit(0), 1500)
          else console.log('{"event":"result","result":{"status":"SUCCESS","response":"unexpected"}}')
        `,
        '--',
      ],
    },
    env: { SystemRoot: process.env.SystemRoot },
  })
  running.stop()
  await assert.rejects(running.done, /已停止/)
})
