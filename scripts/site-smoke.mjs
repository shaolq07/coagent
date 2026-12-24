// Exercise the exact files a visitor would receive. No publishing or client access.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { unzipSync } from 'fflate'

const v = JSON.parse(readFileSync('package.json', 'utf8')).version
const site = resolve('release', 'v' + v, 'site')
const url = pathToFileURL(resolve(site, 'index.html')).href
const archive = 'CoAgent-' + v + '-win-x64.zip'
const contents = unzipSync(readFileSync('release/CoAgent-site-' + v + '.zip'))
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
for (const [name, bytes] of Object.entries(contents)) {
  assert(!name.startsWith('/') && !name.includes('..') && !name.includes('\\'))
  assert.equal(digest(bytes), digest(readFileSync(resolve(site, name))))
}
const sha = digest(readFileSync('release/' + archive))
assert.equal(digest(contents['downloads/' + archive]), sha)
assert.equal(Buffer.from(contents['downloads/SHA256SUMS.txt']).toString(), sha + '  ' + archive + '\n')
assert(!readFileSync(resolve(site, 'index.html'), 'utf8').includes('{{'))
const executablePath = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].find((p) => p && existsSync(p))
const browser = await chromium.launch({ executablePath })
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
  const checkBrand = async () => {
    assert.equal(await page.title(), 'CoAgent · 跨 Agent 协作平台')
    assert.equal(await find('meta[property="og:title"]').getAttribute('content'), await page.title())
    assert.equal(await find('link[rel="icon"]').getAttribute('href'), 'assets/mark.svg')
    assert.equal(
      await find('h1')
        .innerText()
        .then((text) => text.replace(/\s+/g, '')),
      '跨Agent协作平台',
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
  assert.equal(await find('.download').count(), 2)
  for (const a of await find('[download]').all()) {
    assert.equal(
      await a.getAttribute('href'),
      'downloads/' + ((await a.getAttribute('class')) === 'download' ? archive : 'SHA256SUMS.txt'),
    )
  }
  await header(1440)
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
  for (const [id, name] of [
    ['dsh', 'DeepSeek Harness'],
    ['antigravity', 'Antigravity'],
    ['codex', 'Codex'],
  ]) {
    await find('[data-role="' + id + '"]').click()
    assert.equal(await find('.reply span').innerText(), name)
    assert.equal(await find('.question strong').innerText(), '@' + name)
  }
  const visible = () => find('.agentGrid li:visible').count()
  assert.equal(await visible(), 6)
  await find('#expand').click()
  assert.equal(await visible(), 22)
  for (const [kind, count] of [
    ['direct', 9],
    ['history', 6],
    ['all', 6],
  ]) {
    await find('[data-kind="' + kind + '"]').click()
    assert.equal(await visible(), count)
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
  await find('details:nth-of-type(3) summary').click()
  await find('.directoryShot').click()
  await checkZoom('directory.png')
  await find('#zoom button').click()
  await find('#zoom').waitFor({ state: 'hidden' })
  await find('details:nth-of-type(3) summary').click()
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
      assert.equal(
        digest(readFileSync(await download.path())),
        digest(contents[await link.getAttribute('href')]),
      )
      await download.delete()
    }
    await visitor.close()
  } finally {
    server.close()
    server.closeAllConnections()
  }
  assert.deepEqual(errors, [])
  console.log(
    'Verified static bundle, nested deployment downloads, SHA-256, offline assets, 5 widths, themes, zoom, navigation, demo, catalog and FAQ.',
  )
} finally {
  await browser.close()
}
