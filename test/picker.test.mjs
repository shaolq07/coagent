import test from 'node:test'
import assert from 'node:assert/strict'
import { createPicker } from '../backend/picker.mjs'

const encode = (s) => Buffer.from(s, 'utf16le').toString('base64')

function fixture() {
  const calls = []
  const picker = createPicker({
    platform: 'win32',
    root: 'C:\\Windows',
    run(exe, args, options, finish) {
      const call = { exe, args, options, finish, killed: 0 }
      calls.push(call)
      return { kill: () => call.killed++ }
    },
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
  assert.equal(call.options.windowsHide, true)
  assert.ok(!call.options.shell)
  call.finish(null, encode(path) + '\r\n')
  assert.equal(await result, path)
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
