import { execFile } from 'node:child_process'
import { posix, win32 } from 'node:path'

// Use the native Windows shell dialog with an editable path and no "new folder" action.
// Keep the script constant. Base64 avoids the legacy PowerShell console code page.
const script = [
  "$ErrorActionPreference = 'Stop'",
  '$shell = New-Object -ComObject Shell.Application',
  "$folder = $shell.BrowseForFolder(0, 'CoAgent · 选择项目根目录', 0x251, 0)",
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

export function createPicker({
  platform = process.platform,
  root = process.env.SystemRoot,
  run = execFile,
} = {}) {
  let current
  async function pickFolder() {
    const mac = platform === 'darwin'
    if (!mac && platform !== 'win32') throw Error('目录选择器仅支持 Windows 和 macOS，请手动填写项目绝对路径')
    if (current) throw Error('请先完成已打开的目录选择')
    if (!mac && (!root || !/^[A-Za-z]:[\\/]/.test(root))) throw Error(unavailable)
    const exe = mac
      ? '/usr/bin/osascript'
      : win32.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    const args = mac ? ['-e', appleScript] : ['-NoProfile', '-STA', '-NonInteractive', '-Command', script]
    const options = {
      cwd: mac ? '/usr/bin' : win32.dirname(exe),
      windowsHide: true,
      encoding: 'utf8',
      maxBuffer: 128 * 1024,
    }
    return new Promise((resolve, reject) => {
      const request = { cancelled: false }
      current = request
      try {
        request.child = run(exe, args, options, (error, stdout) => {
          current = undefined
          if (request.cancelled) return resolve('')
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
        current = undefined
        reject(Error(unavailable))
      }
    })
  }
  function closePicker() {
    if (!current || current.cancelled) return
    current.cancelled = true
    current.child.kill()
  }
  return { pickFolder, closePicker }
}

export const { pickFolder, closePicker } = createPicker()
