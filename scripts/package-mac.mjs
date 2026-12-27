import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { unzipSync, zipSync } from 'fflate'

// https://nodejs.org/dist/v24.24.0/SHASUMS256.txt
// The verified archive provides both bin/node and its matching LICENSE.
const node = 'v24.24.0'
const runtimes = {
  arm64: 'b44dda7ea8b483f634fc68905757ce3f75f20a52467d748a12dfc364eb605960',
  x64: '9f749d88dc6e897408052afabe47634f9543b3f79a1e019324cbc8adba4c4862',
}
const root = resolve(import.meta.dirname, '..')
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version
const release = join(root, 'release')
const cache = join(release, '.node-cache')
const sums = join(release, 'v' + version, 'SHA256SUMS.txt')
const win = 'CoAgent-' + version + '-win-x64.zip'
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
const tar = process.platform === 'win32' ? join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar'

async function runtime(arch) {
  const dir = 'node-' + node + '-darwin-' + arch
  const name = dir + '.tar.xz'
  const file = join(cache, name)
  if (!existsSync(file)) {
    console.log('下载官方运行环境', name)
    const response = await fetch('https://nodejs.org/dist/' + node + '/' + name, {
      signal: AbortSignal.timeout(180000),
    })
    if (!response.ok) throw Error('Node.js 下载失败 ' + response.status)
    const bytes = Buffer.from(await response.arrayBuffer())
    assert.equal(digest(bytes), runtimes[arch], '下载的运行环境校验失败')
    writeFileSync(file, bytes, { flag: 'wx' })
  }
  assert(lstatSync(file).isFile())
  assert.equal(digest(readFileSync(file)), runtimes[arch], '本地缓存的运行环境校验失败 ' + file)
  const extract = (name) =>
    execFileSync(tar, ['-xOf', file, dir + '/' + name], { maxBuffer: 160 * 1024 ** 2, windowsHide: true })
  const binary = extract('bin/node')
  assert.equal(binary.readUInt32LE(0), 0xfeedfacf, '不是 Mach-O 64 位二进制')
  assert.equal(binary.readUInt32LE(4), arch === 'arm64' ? 0x0100000c : 0x01000007, 'CPU 架构不符')
  const license = extract('LICENSE')
  assert(license.includes('Copyright Node.js contributors'))
  return { binary, license }
}

function sharedFiles() {
  // The Windows release manifest has already restricted the bundle to shipped
  // assets. Never walk an installed or unpacked user's application directory.
  const bytes = readFileSync(join(release, win))
  const line = digest(bytes) + '  ' + win
  assert.equal(readFileSync(sums, 'utf8').split(/\r?\n/)[0], line, '请先生成并验证同版本 Windows 便携包')
  const files = unzipSync(bytes, {
    filter: ({ name }) =>
      /^CoAgent\/(?:dist\/|docs\/|backend\/main\.mjs$|LICENSE$|README\.md$|THIRD_PARTY\.md$|licenses\/NPM-LICENSES\.txt$)/.test(
        name,
      ),
  })
  for (const key of Object.keys(files)) {
    assert(!key.includes('..') && !key.includes('\\') && !/\.(exe|dll|node|cmd|ps1)$/i.test(key), key)
  }
  for (const name of [
    'dist/index.html',
    'dist/mark.svg',
    'backend/main.mjs',
    'LICENSE',
    'README.md',
    'THIRD_PARTY.md',
    'licenses/NPM-LICENSES.txt',
    'docs/AGENTS.md',
  ])
    assert(files['CoAgent/' + name]?.length, '缺少文件 ' + name)
  return { files, line }
}

function packageMac(arch, { binary, license }, files) {
  const chip = arch === 'arm64' ? 'Apple 芯片' : 'Intel 芯片'
  const help = `CoAgent ${version} · macOS ${chip}预览版

需要 macOS 13.5 或以上版本。已包含 Node.js，无需 npm 安装依赖。
预览包尚未经过 Mac 实机验证、Apple Developer ID 签名和公证。若系统阻止运行，请遵循设备安全策略。
如有旧版，请先退出旧服务及相关客户端，私密备份 ~/.coagent/。首次启动会迁移原数据库，旧版无法读取升级后的数据。

1. 完整解压到固定的个人目录，保留整个 CoAgent 文件夹。先安装并登录需要互联的 Agent。
2. 双击 CoAgent.command，终端会启动本机服务并打开默认浏览器。保留终端窗口，请勿分享带有令牌的本机地址。
3. 首次启动会默认勾选检测到的已安装成员。核对成员并选择非敏感项目目录，点「一键互联」写入配置。可先点「查看配置」。后续自动发现的成员需你确认后才会加入。部分客户端需信任钩子、启用插件或单独授权。
4. 重启相应客户端，在同一目录新建会话。用「连接检查」核对实际回调和注入内容。检测到应用并不代表已登录或可以直接回复。
5. 新组在指定目录内默认持续同步和自动加载，历史导入默认关闭。在另一位成员的同项目新会话中输入「继续」。协作台每次发送时可勾选并核对附带记忆。
6. 本机加密记忆、留言和转交任务的正文，使用 macOS 登录钥匙串保护密钥。路径、时间、原客户端日志和备份不在保护范围。提问、引用、附带资料和客户端读取的内容可能发往模型服务，并消耗额度。

按 Control+C 停止本机服务。退出后已配置的钩子仍可能工作。停止共享请暂停或解除互联。
卸载前解除互联并移除手动添加的 MCP 配置，移动目录后请重新配置。此预览版没有 Windows 托盘功能。
`
  const entry = readFileSync(join(root, 'scripts/CoAgent.command'))
  assert(entry.toString().startsWith('#!/bin/sh\n') && !entry.includes(13), '启动脚本须使用 LF 换行')
  const executable = { os: 3, attrs: 0o100755 << 16 }
  const overview = Buffer.from(files['CoAgent/THIRD_PARTY.md'])
    .toString()
    .replace('Windows 便携包内', 'macOS 预览包内')
    .replace(/\n本包采用 Node\.js [^\n]+运行环境。\s*$/, '')
  const bytes = zipSync(
    {
      ...files,
      'CoAgent/CoAgent.command': [entry, executable],
      'CoAgent/bin/node': [binary, executable],
      'CoAgent/licenses/Node-LICENSE.txt': license,
      'CoAgent/THIRD_PARTY.md': Buffer.from(
        overview + '\n本包采用 Node.js ' + node + ' macOS ' + arch + ' 运行环境。\n',
      ),
      'CoAgent/START-HERE.txt': Buffer.from(help),
    },
    { level: 5, os: 3, attrs: 0o100644 << 16 },
  )
  const name = 'CoAgent-' + version + '-macos-' + arch + '.zip'
  const path = join(release, name)
  assert(!existsSync(path) || lstatSync(path).isFile())
  writeFileSync(path, bytes)
  const listing = execFileSync(tar, ['-tvf', path], { windowsHide: true, encoding: 'utf8' })
  for (const exe of ['CoAgent/CoAgent.command', 'CoAgent/bin/node']) {
    assert(
      listing.split(/\r?\n/).some((line) => line.startsWith('-rwxr-xr-x') && line.endsWith(exe)),
      '缺少可执行权限 ' + exe,
    )
  }
  assert.equal(digest(readFileSync(path)), digest(bytes))
  console.log('已验证 macOS 预览包架构和权限', name)
  return digest(bytes) + '  ' + name
}

mkdirSync(cache, { recursive: true })
const { files, line } = sharedFiles()
const manifest = [line]
for (const arch of Object.keys(runtimes)) manifest.push(packageMac(arch, await runtime(arch), files))
assert(lstatSync(sums).isFile())
assert.equal(digest(readFileSync(join(release, win))) + '  ' + win, line, '原始构建已变化，请重新打包')
writeFileSync(sums, manifest.join('\n') + '\n')
