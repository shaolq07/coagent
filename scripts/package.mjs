import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { isBuiltin } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { build } from 'esbuild'
import { writeWindowsIcon } from './windows-icon.mjs'
import { pdfAssets, pdfNotices } from './pdf-assets.mjs'

if (process.platform !== 'win32' || process.arch !== 'x64')
  throw Error('请在 Windows x64 上使用 x64 Node.js 打包。')
const root = resolve(import.meta.dirname, '..')
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version
const filename = 'CoAgent-' + version + '-win-x64.zip'
const release = join(root, 'release')
const cache = join(release, '.license-cache')
mkdirSync(cache, { recursive: true })
const stage = mkdtempSync(join(release, '.coagent-stage-'))
const app = join(stage, 'CoAgent')
const manifest = new Set()

// Only files explicitly produced here may enter the archive. In particular,
// never zip a working copy or an existing unpacked installation.
function output(name) {
  const path = join(app, name)
  mkdirSync(dirname(path), { recursive: true })
  manifest.add('CoAgent/' + name)
  return path
}

function copyAsset(name) {
  if (manifest.has('CoAgent/dist/' + name)) return
  const source = join(root, 'dist', name)
  assert(lstatSync(source).isFile(), '构建产物必须是普通文件 ' + name)
  copyFileSync(source, output('dist/' + name))
  if (!/\.(html|css|js)$/.test(name)) return
  // Vite emits all resources under /assets/. Follow only referenced assets
  // so stale chunks and arbitrary files copied from public/ stay out.
  const references = /\/(assets\/[\w-]+\.(?:js|css|woff2?|svg))(?=["'\x60)])/g
  for (const match of readFileSync(source, 'utf8').matchAll(references)) copyAsset(match[1])
}

async function bundleServer() {
  const result = await build({
    absWorkingDir: root,
    entryPoints: ['backend/main.mjs'],
    outfile: output('backend/main.mjs'),
    target: 'node24',
    platform: 'node',
    format: 'esm',
    bundle: true,
    metafile: true,
    // jsonc-parser's UMD main hides relative require() calls from bundlers.
    mainFields: ['module', 'main'],
    legalComments: 'inline',
    banner: {
      js: 'import { createRequire as coagentRequire } from "node:module";const require = coagentRequire(import.meta.url);',
    },
  })
  const files = Object.values(result.metafile.outputs)
  assert.equal(files.length, 1, '本地服务应生成单个 ESM 文件。')
  for (const dep of files[0].imports) assert(isBuiltin(dep.path), '存在未打包的依赖 ' + dep.path)
  const packages = new Set(
    [
      'react',
      'react-dom',
      'scheduler',
      'lucide-react',
      'liquid-glass-surfaces',
      'marked',
      'pdfjs-dist',
      'papaparse',
      '@fontsource/ibm-plex-sans',
      '@lobehub/icons-static-svg',
      'vite',
      'rolldown',
      'esbuild',
    ].map((name) => 'node_modules/' + name),
  )
  for (const [path, input] of Object.entries(files[0].inputs)) {
    const pkg = path.match(/^.*node_modules\/(?:@[^/]+\/)?[^/]+/)
    if (pkg && input.bytesInOutput) packages.add(pkg[0])
  }
  return [...packages].sort()
}

// Some standalone node.exe installs and the Lobe Icons npm tarball omit
// LICENSE. Fetch only their upstream notices, pinned to the build versions.
async function notice(name, url, copyright) {
  const file = join(cache, name + '.txt')
  if (existsSync(file)) {
    const text = readFileSync(file, 'utf8')
    if (text.includes(copyright)) return text
  }
  console.log('获取许可文本 ' + url)
  const res = await fetch(url, { signal: AbortSignal.timeout(30_000) })
  if (!res.ok) throw Error('下载许可文本失败 ' + res.status + ' ' + url)
  const text = await res.text()
  assert(text.includes(copyright), '许可文本与预期不符 ' + url)
  writeFileSync(file, text)
  return text
}

async function licenses(packages) {
  const sibling = join(dirname(process.execPath), 'LICENSE')
  const local = existsSync(sibling) && statSync(sibling).isFile() ? readFileSync(sibling, 'utf8') : ''
  const node = local.includes('Copyright Node.js contributors')
    ? local
    : await notice(
        'node-' + process.version,
        'https://raw.githubusercontent.com/nodejs/node/' + process.version + '/LICENSE',
        'Copyright Node.js contributors',
      )
  writeFileSync(output('licenses/Node-LICENSE.txt'), node)
  const notices = []
  for (const path of packages) {
    const dir = join(root, path)
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
    const files = readdirSync(dir).filter((name) =>
      /^(?:licen[cs]e|notice|copyright|third-party-license)(?:\.txt|\.md)?$/i.test(name),
    )
    const texts = files.map((name) => readFileSync(join(dir, name), 'utf8'))
    if (pkg.name === 'pdfjs-dist') texts.push(...pdfNotices)
    if (!texts.length && pkg.name === 'saxes' && pkg.version === '6.0.0') {
      texts.push(
        await notice(
          'saxes-6.0.0',
          'https://raw.githubusercontent.com/lddubeau/saxes/211fa0ebec9b628affc09219199639887174bfc3/LICENSE',
          'Copyright (c) Contributors',
        ),
      )
    }
    // gitHead of @lobehub/icons-static-svg 1.107.0 in the npm registry.
    if (!texts.length && pkg.name === '@lobehub/icons-static-svg' && pkg.version === '1.107.0') {
      texts.push(
        await notice(
          'lobe-icons-1.107.0',
          'https://raw.githubusercontent.com/lobehub/lobe-icons/979a584b5e04a0354532c3ec296092ce57d9a9c9/LICENSE',
          'Copyright (c) 2023 LobeHub',
        ),
      )
    }
    assert(texts.length, '缺少依赖许可文本 ' + pkg.name + '@' + pkg.version)
    notices.push([pkg.name + '@' + pkg.version, ...texts].join('\n\n'))
  }
  writeFileSync(output('licenses/NPM-LICENSES.txt'), notices.join('\n\n' + '='.repeat(72) + '\n\n'))
  const overview = readFileSync(join(root, 'docs/THIRD_PARTY.md'), 'utf8')
  writeFileSync(
    output('THIRD_PARTY.md'),
    overview + '\n本包采用 Node.js ' + process.version + ' Windows x64 运行环境。\n',
  )
}

function publishLocal() {
  // Starting desktop with a closed stdin must print the first local URL and
  // exit. Test fixtures live outside the app tree and cannot enter the ZIP.
  const testHome = join(stage, 'smoke')
  mkdirSync(testHome)
  const ready = execFileSync(
    join(app, 'node.exe'),
    ['--disable-warning=ExperimentalWarning', 'backend/main.mjs', 'desktop'],
    {
      cwd: app,
      windowsHide: true,
      input: '',
      encoding: 'utf8',
      timeout: 15000,
      env: { ...process.env, COAGENT_HOME: testHome, COAGENT_DATA: join(testHome, 'data') },
    },
  )
  assert(/^http:\/\/127\.0\.0\.1:\d+\/#token=[0-9a-f]{48}$/.test(ready.trim()), '桌面服务自检失败。')
  const archive = join(stage, filename)
  const files = [...manifest].sort()
  const tar = join(process.env.SystemRoot, 'System32', 'tar.exe')
  execFileSync(tar, ['-a', '-cf', archive, ...files], { cwd: stage, windowsHide: true })
  const entries = execFileSync(tar, ['-tf', archive], { windowsHide: true, encoding: 'utf8' })
  assert.deepEqual(entries.trim().split(/\r?\n/).sort(), files)
  for (const name of [...files, filename]) {
    // Never overwrite an older copy running from the release directory.
    const target = name === filename ? join(release, name) : join(release, 'v' + version, name)
    mkdirSync(dirname(target), { recursive: true })
    assert.equal(realpathSync(dirname(target)), dirname(target), '输出目录不能是链接。')
    assert(!existsSync(target) || lstatSync(target).isFile(), '输出文件不能是链接或目录。')
    copyFileSync(join(stage, name), target)
  }
  const checksum = createHash('sha256').update(readFileSync(archive)).digest('hex') + '  ' + filename + '\n'
  const hashFile = join(release, 'v' + version, 'SHA256SUMS.txt')
  assert(!existsSync(hashFile) || lstatSync(hashFile).isFile(), '校验文件路径不可为链接。')
  writeFileSync(hashFile, checksum)
  console.log(
    '已验证 ' +
      files.length +
      ' 个文件，生成 ' +
      join(release, filename) +
      ' (' +
      (statSync(archive).size / 1024 ** 2).toFixed(1) +
      ' MiB)',
  )
}

try {
  copyFileSync(join(root, 'LICENSE'), output('LICENSE'))
  const start = readFileSync(join(root, 'docs/START-HERE.txt'), 'utf8')
  writeFileSync(output('START-HERE.txt'), '\uFEFF' + start.replace(/\r?\n/g, '\r\n'))
  copyFileSync(join(root, 'docs/network.png'), output('docs/network.png'))
  copyFileSync(join(root, 'docs/night.png'), output('docs/night.png'))
  copyFileSync(join(root, 'docs/AGENTS.md'), output('docs/AGENTS.md'))
  copyFileSync(join(root, 'docs/directory.png'), output('docs/directory.png'))
  const readme = readFileSync(join(root, 'README.md'), 'utf8')
    .replaceAll('(docs/THIRD_PARTY.md)', '(THIRD_PARTY.md)')
    .replace(/\(https:\/\/raw\.githubusercontent\.com\/[^)]+\/docs\/network\.png\)/g, '(docs/network.png)')
  writeFileSync(output('README.md'), readme)
  copyAsset('index.html')
  copyAsset('mark.svg')
  for (const { fileName } of pdfAssets) copyAsset(fileName)
  const packages = await bundleServer()
  await licenses(packages)
  copyFileSync(process.execPath, output('node.exe'))
  const frames = await writeWindowsIcon(join(app, 'dist/mark.svg'), output('CoAgent.ico'))
  console.log('编译 Windows 托盘程序…')
  execFileSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-File', join(root, 'scripts/build-tray.ps1'), '-OutDir', app],
    { windowsHide: true, stdio: 'inherit' },
  )
  const exe = readFileSync(output('CoAgent.exe'))
  assert(
    frames.every((frame) => exe.includes(frame)),
    'Windows 程序内嵌的图标与应用不一致。',
  )
  publishLocal()
} finally {
  // Never clean an existing installation or any other process's staging area.
  const temp = realpathSync(stage)
  if (dirname(temp) === realpathSync(release) && temp === stage)
    rmSync(temp, { recursive: true, force: true })
}
