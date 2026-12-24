// Run after npm run build. Optional --shots keeps the comparison frames in .local.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { serve } from '../backend/server.mjs'

const home = mkdtempSync(join(tmpdir(), 'coagent-motion-'))
const shots = process.argv.includes('--shots') && resolve('.local')
const executablePath = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].find((p) => p && existsSync(p))
const errors = []
let browser, api

async function workspace(reducedMotion) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, reducedMotion })
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  page.setDefaultTimeout(6000)
  await page.goto(api.url)
  await page.getByRole('button', { name: '建立互联' }).waitFor()
  await page.evaluate(() => document.fonts.ready)
  return page
}

function shot(page, name) {
  return page.screenshot({
    path: shots ? join(shots, 'motion-' + name + '.png') : undefined,
    animations: 'allow',
    caret: 'hide',
  })
}

// Compare actual displayed pixels, including CSS opacity, rather than PNG
// metadata or the existence of an animation declaration.
async function compare(page, a, b) {
  return page.evaluate(
    async (frames) => {
      const pixels = await Promise.all(
        frames.map(async (png) => {
          const bytes = Uint8Array.from(atob(png), (s) => s.charCodeAt(0))
          const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }))
          const { width, height } = bitmap
          const ctx = new OffscreenCanvas(width, height).getContext('2d')
          ctx.drawImage(bitmap, 0, 0)
          bitmap.close()
          return ctx.getImageData(0, 0, width, height).data
        }),
      )
      const [left, right] = pixels
      if (left.length !== right.length) throw Error('Viewport changed between screenshots')
      let changed = 0,
        delta = 0
      for (let i = 0; i < left.length; i += 4) {
        const diff = Math.max(
          Math.abs(left[i] - right[i]),
          Math.abs(left[i + 1] - right[i + 1]),
          Math.abs(left[i + 2] - right[i + 2]),
        )
        if (diff) changed++
        delta += diff
      }
      return { changed, meanDelta: Math.round(delta / Math.max(1, changed)) }
    },
    [a.toString('base64'), b.toString('base64')],
  )
}

async function checkWorkspaceFrame(page, webgl) {
  const frame = page.locator('.workspaceFrame[data-lgs-surface][data-lgs-ready]')
  await frame.waitFor()
  assert.equal(await page.locator('[data-lgs-surface]').count(), 1)
  assert.equal(await frame.locator('main .scope select:visible').count(), 1)
  const bounds = await frame.boundingBox()
  assert.ok(bounds.x >= -1 && bounds.x + bounds.width <= page.viewportSize().width + 1)
  // Compare geometry, not Playwright's SVG paint bounds (which include stroke joins).
  await page.waitForFunction(() => {
    const host = document.querySelector('.workspaceFrame')
    const bounds = host.getBoundingClientRect()
    return ['main', '[data-lgs-outline] path'].every((selector) => {
      const box = host.querySelector(selector)?.getBoundingClientRect()
      return box && ['x', 'y', 'width', 'height'].every((key) => Math.abs(box[key] - bounds[key]) < 1)
    })
  })
  if (webgl) {
    const canvas = frame.locator('canvas.frameRefraction[data-ready]')
    await canvas.waitFor()
    assert.equal(await canvas.evaluate((el) => getComputedStyle(el).pointerEvents), 'none')
    assert.ok(
      await canvas.evaluate((el) => {
        const gl = el.getContext('webgl2')
        const program = gl?.getParameter(gl.CURRENT_PROGRAM)
        return !!program && gl.getProgramParameter(program, gl.LINK_STATUS)
      }),
      'Expected the workspace refraction shader to be active',
    )
  }
}

async function checkField(page) {
  const field = page.locator('.diagram canvas.flowField')
  const rail = page.locator('aside canvas.railFlow')
  const fields = page.locator('canvas.flowField, canvas.aurora')
  await Promise.all([field.waitFor(), rail.waitFor()])
  await page.waitForTimeout(900)
  assert.ok(
    await fields.evaluateAll((els) => els.every((el) => getComputedStyle(el).pointerEvents === 'none')),
  )
  const captureFields = () => fields.evaluateAll((els) => els.map((el) => el.toDataURL()))
  const start = await captureFields()
  const before = await shot(page, 'active-a')
  await page.waitForTimeout(650)
  const after = await shot(page, 'active-b')
  const end = await captureFields()
  assert.equal(end.length, 3)
  assert.ok(
    end.every((frame, i) => frame !== start[i]),
    'The aurora, sidebar and diagram fields should animate',
  )
  const motion = await compare(page, before, after)
  assert.ok(motion.changed > 30, 'The running view should visibly change between frames')
  // Hide the three background canvases for one reference frame.
  await fields.evaluateAll((els) =>
    els.forEach((el) => {
      el.style.visibility = 'hidden'
    }),
  )
  const blank = await shot(page, 'reference')
  await fields.evaluateAll((els) => els.forEach((el) => el.style.removeProperty('visibility')))
  const contrast = await compare(page, after, blank)
  assert.ok(contrast.changed > 30 && contrast.meanDelta < 70, 'Expected a visible, low-contrast field')
  console.log('Running view', motion, 'background contrast', contrast)
}

async function checkStatic(page, label) {
  await page.locator('.app.motionOff').waitFor()
  assert.equal(await page.locator('.pulse:visible').count(), 0)
  await page.mouse.move(0, 0)
  await page.waitForTimeout(700)
  const before = await shot(page, label + '-a')
  await page.waitForTimeout(650)
  const after = await shot(page, label + '-b')
  const diff = await compare(page, before, after)
  assert.equal(diff.changed, 0, label + ' should freeze motion')
  console.log(label, diff)
}

async function checkWires(page, count) {
  await page.waitForFunction((n) => document.querySelectorAll('.wire.selected').length === n, count)
  assert.equal(await page.locator('.node[aria-pressed="true"]').count(), count)
  assert.equal(await page.locator('.agent input:checked').count(), count)
  assert.equal(await page.locator('.linked .pulse.wide').count(), count)
}

async function press(page, control, feedback = control) {
  await control.hover()
  await page.waitForTimeout(350)
  const visuals = () =>
    feedback.evaluate((el) => {
      const s = getComputedStyle(el)
      return [s.transform, s.backgroundColor]
    })
  const idle = await visuals()
  await page.mouse.down()
  try {
    await page.waitForTimeout(65)
    assert.ok(await control.evaluate((el) => el.matches(':active')))
    assert.ok(await feedback.evaluate((el) => el.getAnimations().some((a) => a.id === 'press-feedback')))
    assert.notDeepEqual(await visuals(), idle, 'No press feedback on ' + control)
  } finally {
    await page.mouse.up()
  }
}

try {
  if (shots) mkdirSync(shots, { recursive: true })
  for (const dir of ['.claude/projects', '.codex', '.gemini/antigravity/brain', '.dsh/sessions'])
    mkdirSync(join(home, dir), { recursive: true })
  api = await serve(join(home, 'db'), home)
  browser = await chromium.launch({ headless: true, executablePath })
  const page = await workspace('no-preference')
  const button = (name) => page.getByRole('button', { name, exact: true })
  await checkField(page)
  const webgl = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2')
    gl?.getExtension('WEBGL_lose_context')?.loseContext()
    return !!gl && !matchMedia('(prefers-reduced-transparency: reduce), (forced-colors: active)').matches
  })
  await checkWorkspaceFrame(page, webgl)
  await button('Codex').click()
  await button('Claude Code').click()
  await checkWires(page, 2)
  await button('Claude Code').click()
  await checkWires(page, 1)
  assert.ok(await button('建立互联').isDisabled())
  await button('Claude Code').click()
  await checkWires(page, 2)
  const agent = page.locator('.agent').filter({ hasText: 'Antigravity' })
  await agent.click()
  await checkWires(page, 3)
  await agent.click()
  await checkWires(page, 2)

  const toggle = page.locator('.option .switch').first()
  const checked = await toggle.isChecked()
  await press(page, toggle, page.locator('.option').first())
  assert.equal(await toggle.isChecked(), !checked)
  await toggle.click()
  await page.getByRole('textbox', { name: '指定目录' }).fill(home)
  await press(page, button('建立互联'))
  await page.getByRole('dialog').waitFor()
  await page.keyboard.press('Escape')
  await button('关闭动效').click()
  await page.locator('.app.motionOff').waitFor()
  await page.reload() // Also verifies persistence, without a transient toast in comparisons.
  await checkStatic(page, 'manual-off')
  await button('开启动效').click()
  await page.locator('.app:not(.motionOff)').waitFor()
  await page.reload()
  await button('关闭动效').waitFor()
  await button('Codex').click()
  await button('Claude Code').click()
  for (const width of [768, 390, 360]) {
    await page.setViewportSize({ width, height: 844 })
    await page.waitForTimeout(350)
    await checkWorkspaceFrame(page, webgl)
    const overflow = await page.evaluate(() =>
      [...document.querySelectorAll('html,body,.app,header,main,.content')]
        .filter((el) => el.scrollWidth > el.clientWidth + 1)
        .map((el) => [el.tagName, el.className, el.scrollWidth, el.clientWidth]),
    )
    assert.deepEqual(overflow, [], 'Horizontal overflow at ' + width + 'px: ' + JSON.stringify(overflow))
    const wire = width < 580 ? '.wireSmall.selected' : '.wire.selected'
    assert.equal(await page.locator(wire + ':visible').count(), 2)
    if (shots) await shot(page, 'width-' + width)
  }
  const reduced = await workspace('reduce')
  await checkStatic(reduced, 'system-reduce')
  assert.ok(await reduced.getByRole('button', { name: '开启动效' }).isDisabled())
  assert.deepEqual(errors, [])
  console.log(
    'Motion smoke passed: field, selection, press feedback, manual and system controls, mobile widths, console.',
  )
} finally {
  await browser?.close()
  api?.close()
  if (dirname(home) === resolve(tmpdir())) rmSync(home, { recursive: true, force: true, maxRetries: 4 })
}
