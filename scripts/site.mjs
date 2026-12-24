// Assemble a static, self-contained site from the verified release archives.
// Never advertise a package from a different revision or an unpublished URL.
import { copyFileSync, readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs'
import { join, resolve, relative } from 'node:path'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { zipSync } from 'fflate'
import { catalog } from '../backend/catalog.mjs'
import { supportsDirectReply } from '../backend/runner.mjs'
import { drawLoop } from './loop-art.mjs'
import { buildSync } from 'esbuild'
const root = resolve(import.meta.dirname, '..')
const read = (p) => readFileSync(join(root, p), 'utf8')
const v = JSON.parse(read('package.json')).version
assert.match(v, /^\d+\.\d+\.\d+$/)
const version = 'v' + v
const sums = read('release/' + version + '/SHA256SUMS.txt')
// Select from fixed filenames only. A Windows-only manifest must never pick up
// leftover macOS archives from an older build of the same version.
const packages = [{ platform: 'win-x64', label: 'Windows' }]
if (sums.trimEnd().split('\n').length === 3) {
  packages.push(
    { platform: 'macos-arm64', label: 'macOS · Apple 芯片' },
    { platform: 'macos-x64', label: 'macOS · Intel' },
  )
}
const downloads = packages.map(({ platform, label }) => {
  const name = 'CoAgent-' + v + '-' + platform + '.zip'
  const bytes = readFileSync(join(root, 'release', name))
  const digest = createHash('sha256').update(bytes).digest('hex')
  return { label, bytes, path: 'downloads/' + name, line: digest + '  ' + name + '\n' }
})
assert.equal(sums, downloads.map((d) => d.line).join(''), '版本或校验值不匹配，请重新构建便携包。')
const [win, ...mac] = downloads
const site = join(root, 'release', version, 'site')
const entries = new Set()
function out(file) {
  entries.add(file)
  return join(site, file)
}
for (const folder of ['assets', 'downloads']) mkdirSync(join(site, folder), { recursive: true })
for (const item of downloads) writeFileSync(out(item.path), item.bytes)
writeFileSync(out('downloads/SHA256SUMS.txt'), sums)
for (const name of ['style.css', 'site.js', 'en.css', 'en.js'])
  copyFileSync(join(root, 'site', name), out(name))
for (const name of ['network', 'night', 'directory'])
  copyFileSync(join(root, 'docs', name + '.png'), out('assets/' + name + '.png'))
const dir = 'node_modules/@fontsource/ibm-plex-sans'
for (const weight of [400, 500, 600, 700]) {
  copyFileSync(
    join(root, dir, 'files/ibm-plex-sans-latin-' + weight + '-normal.woff2'),
    out('assets/plex-' + weight + '.woff2'),
  )
}
const icons = {
  codex: 'codex-color',
  claude: 'claude-color',
  antigravity: 'antigravity-color',
  dsh: 'deepseek-color',
  cursor: 'cursor',
  opencode: 'opencode',
  gemini: 'gemini-color',
  copilot: 'githubcopilot',
  cline: 'cline',
  kiro: 'kiro-color',
  trae: 'trae-color',
  kimi: 'kimi-color',
  qwen: 'qwen-color',
  qoder: 'qoder-color',
  codebuddy: 'codebuddy-color',
  devin: 'windsurf',
  goose: 'goose',
  amp: 'amp-color',
  vibe: 'mistral-color',
  openhands: 'openhands-color',
  github: 'github',
}
for (const [id, icon] of Object.entries(icons)) {
  copyFileSync(
    join(root, 'node_modules/@lobehub/icons-static-svg/icons', icon + '.svg'),
    out('assets/' + id + '.svg'),
  )
}
const notices = read('release/' + version + '/CoAgent/licenses/NPM-LICENSES.txt')
  .split('\n\n' + '='.repeat(72) + '\n\n')
  .filter((s) => s.startsWith('@lobehub/') || s.startsWith('@fontsource/'))
assert.equal(notices.length, 2)
writeFileSync(out('licenses.txt'), [read('LICENSE'), ...notices].join('\n\n'))
const brand = readFileSync(join(root, 'public/mark.svg'))
assert(
  brand.equals(readFileSync(join(root, 'release', version, 'CoAgent/dist/mark.svg'))),
  '图标有改动，请先重新打包 Windows 版。',
)
writeFileSync(out('assets/mark.svg'), brand)
drawLoop(out('assets/loop.png'))
// A classic script also works from an extracted site preview opened via file://.
buildSync({
  entryPoints: [join(root, 'site/loop.js')],
  bundle: true,
  format: 'iife',
  minify: true,
  outfile: out('loop.js'),
})
const native = {
  codex: 'Codex',
  claude: 'Claude Code',
  antigravity: 'Antigravity',
  dsh: 'DeepSeek Harness',
  cursor: 'Cursor',
  opencode: 'OpenCode',
}
const all = { ...native, ...Object.fromEntries(catalog.map((c) => [c.id, c.name])) }
const direct = new Set(Object.keys(all).filter(supportsDirectReply))
const alias = {
  codex: 'cx',
  dsh: 'deepseek',
  claude: 'cc',
  antigravity: 'agy',
  devin: 'windsurf',
  vibe: 'mistral',
}
const promptOnly = new Set(['copilot', 'kiro', 'codebuddy', 'devin', 'openhands'])
function icon(id) {
  return icons[id]
    ? '<img width="32" height="32" alt="" src="assets/' + id + '.svg" class="icon-' + id + '">'
    : '<b aria-hidden="true">' + (id === 'zed' ? 'Z' : 'JB') + '</b>'
}
const logoRow = Object.keys(native)
  .map((id) => '<span title="' + all[id] + '">' + icon(id) + '<b>' + all[id] + '</b></span>')
  .join('')
const agentRows = Object.entries(all)
  .map(([id, name]) => {
    const mode = native[id]
      ? '可导入历史'
      : promptOnly.has(id)
        ? '同步提问'
        : id === 'jetbrains'
          ? '手动配置 MCP'
          : ['goose', 'zed'].includes(id)
            ? 'MCP 检索'
            : '同步新问答'
    return (
      '<li data-keys="' +
      id +
      ' ' +
      (alias[id] || '') +
      '" data-direct="' +
      direct.has(id) +
      '" data-history="' +
      !!native[id] +
      '">' +
      icon(id) +
      '<div><strong>' +
      name +
      '</strong><small>' +
      mode +
      ' · ' +
      (direct.has(id) ? '直接回复' : '客户端转交') +
      '</small></div></li>'
    )
  })
  .join('\n')
const values = {
  WIN: win.path,
  MAC_LINK: mac.length ? '<a href="#download">macOS 预览</a>' : '',
  MAC_DOWNLOADS: mac
    .map((d) => '<a class="macDownload" download href="' + d.path + '">' + d.label + '</a>')
    .join('\n'),
  MAC_DOWNLOADS_EN: mac
    .map(
      (d) =>
        '<a class="macDownload" download href="' +
        d.path +
        '">' +
        d.label.replace('Apple 芯片', 'Apple silicon') +
        '</a>',
    )
    .join('\n'),
  VERSION: v,
  SIZE: (win.bytes.length / 1e6).toFixed(1),
  COUNT: Object.keys(all).length,
  DIRECT: direct.size,
  LOGOS: logoRow,
  AGENTS: agentRows,
}
for (const page of ['index.html', 'en.html']) {
  writeFileSync(
    out(page),
    read('site/' + page).replace(/\{\{(\w+)\}\}/g, (_, key) => {
      assert.ok(Object.hasOwn(values, key))
      return values[key]
    }),
  )
}
const files = Object.fromEntries([...entries].sort().map((name) => [name, readFileSync(join(site, name))]))
// Include only our allowlist. Exclude local screenshots, data, credentials and unrelated files.
for (const file of readdirSync(site, { recursive: true, withFileTypes: true })) {
  if (file.isDirectory()) continue
  const key = relative(site, join(file.parentPath, file.name)).replaceAll('\\', '/')
  assert(entries.has(key), '网页目录中有非构建文件，请先核对 ' + key)
}
const bundle = join(root, 'release', 'CoAgent-site-' + v + '.zip')
writeFileSync(bundle, zipSync(files, { level: 0 }))
console.log('Static site:', site, '\nBundle:', bundle, '\nSHA256:\n' + sums)
