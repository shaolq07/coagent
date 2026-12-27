import test from 'node:test'
import assert from 'node:assert/strict'
import { createPicker } from '../backend/picker.mjs'

const encode = (s) => Buffer.from(s, 'utf16le').toString('base64')

function fixture(options = {}) {
  const calls = []
  const picker = createPicker({
    platform: 'win32',
    root: 'C:\\Windows',
    run(exe, args, options, finish) {
      const call = { exe, args, options, finish, killed: 0 }
      calls.push(call)
      return { kill: () => call.killed++ }
    },
    ...options,
  })
  return { calls, ...picker }
}

test('folder picker uses fixed system PowerShell arguments and preserves Unicode paths', async () => {
  const { pickFolder, calls } = fixture()
  const path = "D:\\项目 A\\it's $工作室 & (测试)"
  const result = pickFolder(path)
  const [call] = calls
  assert.equal(call.exe, 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
  assert.deepEqual(call.args.slice(0, 4), ['-NoProfile', '-STA', '-NonInteractive', '-Command'])
  assert.equal(call.args.length, 5)
  assert.ok(!call.args.join(' ').includes(path))
  assert.match(call.args[4], /\$owner\.TopMost = \$true/)
  assert.match(call.args[4], /BrowseForFolder\(\$owner\.Handle/)
  assert.match(call.args[4], /finally \{ \$owner\.Dispose\(\) \}/)
  assert.equal(call.options.windowsHide, true)
  assert.ok(!call.options.shell)
  call.finish(null, encode(path) + '\r\n')
  assert.equal(await result, path)
  const cancelled = pickFolder()
  calls[1].finish(null, '')
  assert.equal(await cancelled, '')
})

test('Windows packages use the bundled native picker, without looking up PowerShell', async () => {
  const native = 'D:\\应用 程序\\CoAgent.exe'
  const { pickFolder, calls } = fixture({ native, root: '' })
  const picked = pickFolder()
  assert.equal(calls[0].exe, native)
  assert.deepEqual(calls[0].args, ['--pick-folder'])
  assert.equal(calls[0].options.cwd, 'D:\\应用 程序')
  assert.ok(!calls[0].options.shell)
  calls[0].finish(null, encode('D:\\测试 项目'))
  assert.equal(await picked, 'D:\\测试 项目')
  const cancelled = pickFolder()
  calls[1].finish(null, '')
  assert.equal(await cancelled, '')
})

test('folder picker permits one request and closes only its owned process on shutdown', async () => {
  const { pickFolder, closePicker, calls } = fixture()
  closePicker()
  const first = pickFolder()
  await assert.rejects(pickFolder(), /已打开/)
  assert.equal(calls.length, 1)
  closePicker()
  closePicker()
  assert.equal(calls[0].killed, 1)
  calls[0].finish(Error('stopped'))
  assert.equal(await first, '')
  closePicker()
  assert.equal(calls[0].killed, 1)
})

test('folder picker rejects errors and non-directory responses without exposing shell details', async () => {
  const { pickFolder, calls } = fixture()
  for (const response of [[Error('private')], [null, 'bad-data'], [null, encode('relative')]]) {
    const result = pickFolder()
    calls.at(-1).finish(...response)
    await assert.rejects(result, /请手动填写/)
  }
  const run = () => assert.fail('should not launch')
  await assert.rejects(createPicker({ platform: 'linux', run }).pickFolder(), /仅支持 Windows/)
  await assert.rejects(createPicker({ platform: 'win32', root: '', run }).pickFolder(), /请手动填写/)
})

test('a stuck picker times out and its late callback cannot release the next picker', async () => {
  const { pickFolder, calls } = fixture({ timeoutMs: 15 })
  await assert.rejects(pickFolder(), /超时/)
  assert.equal(calls[0].killed, 1)
  const next = pickFolder()
  calls[0].finish(null, encode('C:\\stale'))
  await assert.rejects(pickFolder(), /已打开/)
  calls[1].finish(null, encode('C:\\next'))
  assert.equal(await next, 'C:\\next')
  assert.equal(calls[1].killed, 0)
})

test('abort cancels only the associated picker without waiting for its process callback', async () => {
  const { pickFolder, calls } = fixture()
  assert.equal(await pickFolder(AbortSignal.abort()), '')
  assert.equal(calls.length, 0)
  const first = new AbortController()
  const result = pickFolder(first.signal)
  first.abort()
  assert.equal(await result, '')
  assert.equal(calls[0].killed, 1)
  const second = new AbortController()
  const next = pickFolder(second.signal)
  calls[0].finish(Error('late'))
  calls[1].finish(null, encode('D:\\新项目'))
  assert.equal(await next, 'D:\\新项目')
  second.abort()
  assert.equal(calls[1].killed, 0)
})

test('a synchronous launch failure or kill exception cannot wedge the picker', async () => {
  let tries = 0
  const { pickFolder, closePicker } = fixture({
    run() {
      if (!tries++) throw Error('private launch details')
      return {
        kill() {
          throw Error('already exited')
        },
      }
    },
  })
  await assert.rejects(pickFolder(), /请手动填写/)
  for (let i = 0; i < 2; i++) {
    const result = pickFolder()
    closePicker()
    assert.equal(await result, '')
  }
})
