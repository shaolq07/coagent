// Exercise the exact files a visitor would receive. No publishing or client access.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { unzipSync } from 'fflate'
import { catalog } from '../backend/catalog.mjs'
import { supportsDirectReply } from '../backend/runner.mjs'

const v = JSON.parse(readFileSync('package.json', 'utf8')).version
const site = resolve('release', 'v' + v, 'site')
const url = pathToFileURL(resolve(site, 'index.html')).href
const archive = 'CoAgent-' + v + '-win-x64.zip'
const sums = readFileSync('release/v' + v + '/SHA256SUMS.txt', 'utf8')
const mac =
  sums.trimEnd().split('\n').length === 3
    ? ['CoAgent-' + v + '-macos-arm64.zip', 'CoAgent-' + v + '-macos-x64.zip']
    : []
const archives = [archive, ...mac]
const contents = unzipSync(readFileSync('release/CoAgent-site-' + v + '.zip'))
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
for (const [name, bytes] of Object.entries(contents)) {
  assert(!name.startsWith('/') && !name.includes('..') && !name.includes('\\'))
  assert.equal(digest(bytes), digest(readFileSync(resolve(site, name))))
}
const expected = archives.map((name) => {
  const sha = digest(readFileSync('release/' + name))
  assert.equal(digest(contents['downloads/' + name]), sha)
  return sha + '  ' + name + '\n'
})
assert.equal(sums, expected.join(''))
assert.equal(Buffer.from(contents['downloads/SHA256SUMS.txt']).toString(), sums)
assert.deepEqual(
  Object.keys(contents)
    .filter((key) => key.startsWith('downloads/'))
    .sort(),
  [...archives, 'SHA256SUMS.txt'].map((name) => 'downloads/' + name).sort(),
)
assert(!readFileSync(resolve(site, 'index.html'), 'utf8').includes('{{'))
const executablePath = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].find((p) => p && existsSync(p))
const browser = await chromium.launch({ executablePath, args: ['--enable-unsafe-swiftshader'] })
const errors = []
mkdirSync('.local', { recursive: true })
try {
  const page = await browser.newPage({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(7000)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('requestfailed', (r) => errors.push(r.url()))
  page.on('request', (r) => {
    const href = r.url().split('#')[0]
    if (href !== url && !Object.hasOwn(contents, href.slice(new URL('.', url).href.length))) errors.push(href)
  })
  await page.goto(url)
  const find = (s) => page.locator(s)
  assert(await find('.glints').isHidden(), 'Reduced motion should keep the still poster')
  const checkBrand = async () => {
    assert.equal(await page.title(), 'CoAgent · 跨 Agent 无缝接续')
    assert.equal(await find('meta[property="og:title"]').getAttribute('content'), await page.title())
    assert.equal(await find('link[rel="icon"]').getAttribute('href'), 'assets/mark.svg')
    assert.equal(
      await find('h1')
        .innerText()
        .then((text) => text.replace(/\s+/g, '')),
      '跨Agent无缝接续',
    )
    assert.deepEqual(
      await find('.wordmark img,.deskTop > img').evaluateAll((imgs) =>
        imgs.map(
          (img) => img.getAttribute('src') === 'assets/mark.svg' && getComputedStyle(img).filter === 'none',
        ),
      ),
      [true, true, true],
    )
  }
  const header = async (width) => {
    await checkBrand()
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth),
      width,
      'Horizontal overflow at ' + width,
    )
    await page.evaluate(() => document.fonts.ready)
    const heroLines = await find('.message h1, .message p:not(.build)').evaluateAll((items) =>
      items.map((el) => Math.round(el.offsetHeight / parseFloat(getComputedStyle(el).lineHeight))),
    )
    assert.deepEqual(heroLines, [2, 2], 'Unexpected line break at ' + width)
    await page.screenshot({ path: '.local/site33-' + width + '.png', fullPage: true })
  }
  assert.equal(
    await page.evaluate(() =>
      [...document.querySelectorAll('a[href^="#"]')].every((a) => document.querySelector(a.hash)),
    ),
    true,
  )
  const links = (selector) => find(selector).evaluateAll((items) => items.map((a) => a.getAttribute('href')))
  assert.deepEqual(await links('a.download[download]'), ['downloads/' + archive, 'downloads/' + archive])
  const macSelector = '.macDownloads a.macDownload[download]'
  assert.deepEqual(
    await links(macSelector),
    mac.map((name) => 'downloads/' + name),
  )
  assert.equal(
    await find('a[href="#download"]').filter({ hasText: 'macOS 预览' }).count(),
    mac.length ? 1 : 0,
  )
  if (mac.length) {
    assert.match(await find(macSelector).first().innerText(), /Apple/)
    assert.match(await find(macSelector).last().innerText(), /Intel/)
  }
  assert.deepEqual(
    (await links('[download]')).sort(),
    [archive, ...archives, 'SHA256SUMS.txt'].map((name) => 'downloads/' + name).sort(),
  )
  await header(1440)
  assert.equal(await find('.setupLink').getAttribute('href'), '#start')
  assert.match(await find('#start .guide').innerText(), /自动检测.*默认勾选.*一键互联/s)
  assert.match(await find('.faq').textContent(), /新发现.*勾选新成员.*保存更改.*暂不加入/s)
  await find('.theme').click()
  await page.reload()
  assert.equal(await find('html').getAttribute('data-theme'), 'dark')
  await checkBrand()
  await page.screenshot({ path: '.local/site33-dark.png' })
  // A lazy screenshot can still be decoding when the dialog opens on a cold browser.
  const checkZoom = async (name) => {
    const image = find('#zoom[open] img')
    await image.waitFor({ state: 'visible' })
    await image.evaluate((el) => el.decode())
    assert((await image.getAttribute('src')).endsWith('/' + name))
  }
  await find('.product').click()
  await checkZoom('night.png')
  await page.keyboard.press('Escape')
  await find('#zoom').waitFor({ state: 'hidden' })
  await find('.theme').click()
  assert.equal(await find('.source span').innerText(), 'Codex')
  assert.equal(await find('.reply span').innerText(), 'Claude Code')
  assert.match(await find('.reply p').innerText(), /青鹭 27.*CSV/)
  for (const [id, name] of [
    ['dsh', 'DeepSeek Harness'],
    ['antigravity', 'Antigravity'],
    ['codex', 'Codex'],
    ['claude', 'Claude Code'],
  ]) {
    await find('[data-role="' + id + '"]').click()
    assert.equal(await find('.reply span').innerText(), name)
    assert.equal(await find('.source span').innerText(), id === 'codex' ? 'Claude Code' : 'Codex')
    assert.equal(await find('.question span').innerText(), name + ' 新会话')
    assert.equal(await find('.question strong').innerText(), '继续')
    for (const choice of ['JSON', 'CSV']) {
      await find('#format').selectOption(choice)
      const reply = await find('.reply p').innerText()
      assert.ok(reply.includes('青鹭 27') && reply.includes(choice))
      assert.ok(!reply.includes(choice === 'JSON' ? 'CSV' : 'JSON'))
    }
  }
  const visible = () => find('.agentGrid li:visible').count()
  const presets = ['codex', 'claude', 'antigravity', 'dsh', 'cursor', 'opencode', ...catalog.map((c) => c.id)]
  const direct = presets.filter(supportsDirectReply)
  assert.equal(await visible(), 6)
  await find('#expand').click()
  assert.equal(await visible(), presets.length)
  for (const [kind, count] of [
    ['direct', direct.length],
    ['history', 6],
    ['all', 6],
  ]) {
    await find('[data-kind="' + kind + '"]').click()
    assert.equal(await visible(), count)
    if (kind === 'direct') {
      const ids = await find('.agentGrid li:visible').evaluateAll((items) =>
        items.map((li) => li.dataset.keys.split(' ')[0]),
      )
      assert.deepEqual(ids.sort(), direct.sort())
    }
  }
  for (const [q, name] of [
    ['@cc', 'Claude Code'],
    ['@cx', 'Codex'],
    ['agy', 'Antigravity'],
    ['dsh', 'DeepSeek Harness'],
    ['unknown', ''],
  ]) {
    await find('#searchBox').fill(q)
    assert.equal(await visible(), name ? 1 : 0, q)
    if (name) assert.equal(await find('.agentGrid li:visible strong').innerText(), name)
  }
  await find('#searchBox').fill('')
  const missingAgent = find('details:has(.directoryShot) summary')
  await missingAgent.click()
  await find('.directoryShot').click()
  await checkZoom('directory.png')
  await find('#zoom button').click()
  await find('#zoom').waitFor({ state: 'hidden' })
  await missingAgent.click()
  await find('details:last-child summary').click()
  assert(await find('details:last-child p').isVisible())
  await find('details:last-child summary').click()
  await page.evaluate(async () => {
    for (const i of document.images) {
      i.loading = 'eager'
      if (i.src) await i.decode()
    }
    window.scrollTo(0, 0)
  })
  for (const [width, height] of [
    [1024, 800],
    [768, 1024],
    [390, 844],
    [320, 760],
  ]) {
    await page.setViewportSize({ width, height })
    await header(width)
  }
  await find('.menu').click()
  await find('nav [href="#agents"]').click()
  assert(!(await find('nav').isVisible()))
  assert.equal(new URL(page.url()).hash, '#agents')
  // Hold the CSS backdrop still so a frame change must come from the loop itself.
  for (const software of [false, true]) {
    const scene = await browser.newPage({
      viewport: { width: 1024, height: 800 },
      reducedMotion: 'no-preference',
    })
    scene.setDefaultTimeout(10000)
    scene.on('pageerror', (e) => errors.push(e.message))
    if (software)
      await scene.addInitScript(() => {
        const get = HTMLCanvasElement.prototype.getContext
        HTMLCanvasElement.prototype.getContext = function (type, ...options) {
          return type === 'webgl2' ? null : get.call(this, type, ...options)
        }
      })
    await scene.goto(url)
    await scene.addStyleTag({
      content: '* { animation:none !important; transition:none !important } html { scroll-behavior:auto }',
    })
    const glass = scene.locator('.glints')
    await glass.waitFor({ state: 'visible' })
    await scene.locator('.ribbon img').evaluate((el) => el.decode())
    const first = await glass.screenshot()
    await scene.waitForTimeout(470)
    assert(!first.equals(await glass.screenshot()), 'Glass reflections must move on a stationary poster')
    await scene.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
    await glass.waitFor({ state: 'hidden' })
    await scene.evaluate(() => window.scrollTo(0, 0))
    await glass.waitFor({ state: 'visible' })
    await scene.emulateMedia({ reducedMotion: 'reduce' })
    await glass.waitFor({ state: 'hidden' })
    assert(await scene.locator('.ribbon img').isVisible())
    await scene.close()
  }
  // Serve the archive itself under a subdirectory and click the real downloads.
  const prefix = '/products/coagent/'
  const types = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css',
    '.js': 'text/javascript',
    '.svg': 'image/svg+xml',
    '.woff2': 'font/woff2',
    '.png': 'image/png',
    '.txt': 'text/plain',
    '.zip': 'application/zip',
  }
  const server = createServer((req, res) => {
    const file = req.url.slice(prefix.length) || 'index.html'
    if (!req.url.startsWith(prefix) || !Object.hasOwn(contents, file)) {
      res.writeHead(404).end()
      return
    }
    res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream' })
    res.end(contents[file])
  })
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok))
  try {
    const visitor = await browser.newPage({ reducedMotion: 'reduce' })
    const base = 'http://127.0.0.1:' + server.address().port + prefix
    await visitor.route('**/*', (route) =>
      route.request().url().startsWith(base) ? route.continue() : route.abort(),
    )
    await visitor.goto(base)
    for (const link of await visitor.locator('a[download]').all()) {
      const [download] = await Promise.all([visitor.waitForEvent('download'), link.click()])
      assert.equal(await download.failure(), null)
      const href = await link.getAttribute('href')
      assert.equal(download.suggestedFilename(), href.split('/').at(-1))
      assert.equal(digest(readFileSync(await download.path())), digest(contents[href]))
      await download.delete()
    }
    visitor.on('pageerror', (error) => errors.push(error.message))
    visitor.on('requestfailed', (req) => errors.push(req.url()))
    await visitor.locator('#pricing summary').click()
    assert.match(await visitor.locator('#pricing').innerText(), /不会自动转付费/)
    await visitor.locator('.english').click()
    assert.equal(visitor.url(), base + 'en.html')
    assert.equal(await visitor.locator('html').getAttribute('lang'), 'en')
    assert.equal(await visitor.locator('.setupLink').getAttribute('href'), '#setup')
    assert.match(await visitor.locator('#setup ol').innerText(), /preselects installed agents.*一键互联/s)
    assert.match(await visitor.locator('#setup').innerText(), /勾选新成员.*保存更改.*暂不加入/s)
    assert(!Object.keys(contents).some((file) => /billing|paddle|\.env/i.test(file)))
    assert(!Buffer.from(contents['en.html']).toString().includes('{{'))
    assert.equal(await visitor.locator('form,iframe').count(), 0)
    assert.match(await visitor.locator('#pricing').innerText(), /No card required|won[’']t need a card/i)
    assert.match(await visitor.locator('#pricing s').innerText(), /7\.99/)
    assert.match(await visitor.locator('#pricing strong').innerText(), /\$0/)
    assert.deepEqual(
      (
        await visitor.locator('a[download]').evaluateAll((links) => links.map((a) => a.getAttribute('href')))
      ).sort(),
      [...archives, 'SHA256SUMS.txt'].map((name) => 'downloads/' + name).sort(),
    )
    for (const width of [1440, 1024, 768, 390, 320]) {
      await visitor.setViewportSize({ width, height: 860 })
      await visitor.evaluate(() => document.fonts.ready)
      assert.equal(await visitor.evaluate(() => document.documentElement.scrollWidth), width)
    }
    await visitor.locator('a[href="#pricing"]').first().click()
    assert.equal(new URL(visitor.url()).hash, '#pricing')
    await visitor.locator('.theme').click()
    assert.equal(await visitor.locator('html').getAttribute('data-theme'), 'dark')
    await visitor.locator('a[hreflang="zh-CN"]').first().click()
    assert.equal(await visitor.locator('html').getAttribute('lang'), 'zh-CN')
    await visitor.close()
  } finally {
    server.close()
    server.closeAllConnections()
  }
  assert.deepEqual(errors, [])
  console.log(
    'Verified static bundle, nested deployment downloads, SHA-256, offline assets, animated loop, 2D fallback, motion preferences, 5 widths, themes, zoom, navigation, demo, catalog and FAQ.',
  )
} finally {
  await browser.close()
}
