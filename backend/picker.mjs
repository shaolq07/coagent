import { execFile } from 'node:child_process'
import { posix, win32 } from 'node:path'
import { launcher } from './windows.mjs'

// Development fallback when the Windows launcher is not packaged.
// Keep the script constant. Base64 avoids the legacy PowerShell console code page.
const script = [
  "$ErrorActionPreference = 'Stop'",
  'Add-Type -AssemblyName System.Windows.Forms',
  '$shell = New-Object -ComObject Shell.Application',
  // A hidden console has no foreground owner. Give the shell dialog its own
  // topmost owner so it doesn't disappear behind a maximized browser.
  '$owner = New-Object System.Windows.Forms.Form',
  'try {',
  "  $owner.Text = 'CoAgent · 选择项目根目录'",
  "  $owner.StartPosition = 'CenterScreen'",
  '  $owner.Opacity = 0',
  '  $owner.TopMost = $true',
  '  $owner.Show()',
  '  $owner.Activate()',
  '  $folder = $shell.BrowseForFolder($owner.Handle.ToInt32(), $owner.Text, 0x251, 0)',
  '} finally { $owner.Dispose() }',
  'if ($null -eq $folder) { exit 0 }',
  '$path = $folder.Self.Path',
  'if (-not [IO.Directory]::Exists($path)) { exit 1 }',
  '[Console]::Write([Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($path)))',
].join('\n')

// macOS Standard Additions returns a local POSIX path. Keep cancellation
// distinct from an automation failure, and preserve leading/trailing spaces.
const appleScript = [
  'try',
  'return POSIX path of (choose folder with prompt "CoAgent · 选择项目根目录")',
  'on error number -128',
  'return ""',
  'end try',
].join('\n')

const unavailable = '无法打开系统目录选择器，请手动填写项目绝对路径'
const timedOut = '选择文件夹超时，请重新选择或手动填写项目绝对路径'

export function createPicker({
  platform = process.platform,
  root = process.env.SystemRoot,
  native = launcher,
  run = execFile,
  timeoutMs = 90_000,
} = {}) {
  let current
  async function pickFolder(signal) {
    if (!(signal instanceof AbortSignal)) signal = undefined
    if (signal?.aborted) return ''
    const mac = platform === 'darwin'
    if (!mac && platform !== 'win32') throw Error('目录选择器仅支持 Windows 和 macOS，请手动填写项目绝对路径')
    if (current) throw Error('请先完成已打开的目录选择')
    if (!mac && !native && (!root || !/^[A-Za-z]:[\\/]/.test(root))) throw Error(unavailable)
    const exe = mac
      ? '/usr/bin/osascript'
      : native || win32.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    const args = mac
      ? ['-e', appleScript]
      : native
        ? ['--pick-folder']
        : ['-NoProfile', '-STA', '-NonInteractive', '-Command', script]
    const options = {
      cwd: mac ? '/usr/bin' : win32.dirname(exe),
      windowsHide: true,
      encoding: 'utf8',
      maxBuffer: 128 * 1024,
    }
    return new Promise((resolve, reject) => {
      let child
      const cancel = () => stop(false)
      const timer = setTimeout(() => stop(true), timeoutMs)
      current = cancel
      signal?.addEventListener('abort', cancel, { once: true })
      // Release synchronously, even if the native process never acknowledges
      // termination. A late callback must not unlock a newer picker.
      function release() {
        if (current !== cancel) return false
        current = undefined
        clearTimeout(timer)
        signal?.removeEventListener('abort', cancel)
        return true
      }
      function stop(expired) {
        if (!release()) return
        try {
          child?.kill()
        } catch {
          // The dialog may already have closed.
        }
        if (expired) reject(Error(timedOut))
        else resolve('')
      }
      try {
        child = run(exe, args, options, (error, stdout) => {
          if (!release()) return
          if (error) return reject(Error(unavailable))
          if (mac) {
            const path = stdout.replace(/\r?\n$/, '')
            if (path && (!posix.isAbsolute(path) || /[\r\n\0]/.test(path))) return reject(Error(unavailable))
            return resolve(path)
          }
          const encoded = stdout.trim()
          if (!encoded) return resolve('')
          const bytes = Buffer.from(encoded, 'base64')
          const path = bytes.toString('utf16le')
          if (
            bytes.toString('base64') !== encoded ||
            bytes.length % 2 ||
            !win32.isAbsolute(path) ||
            /[\r\n\0]/.test(path)
          )
            return reject(Error(unavailable))
          resolve(path)
        })
      } catch {
        if (release()) reject(Error(unavailable))
      }
    })
  }
  function closePicker() {
    current?.()
  }
  return { pickFolder, closePicker }
}

export const { pickFolder, closePicker } = createPicker()
