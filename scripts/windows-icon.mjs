import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { chromium } from 'playwright-core'

// Rasterize the bundled application SVG at each Windows shell size. This
// build step uses the same browser engine as the desktop window and site.
export async function writeWindowsIcon(svg, target) {
  const executablePath = [
    process.env.CHROME_PATH,
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
  ].find((path) => path && existsSync(path))
  assert(executablePath, '生成 Windows 图标需要 Edge、Chrome 或 CHROME_PATH。')
  const sizes = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256]
  const src = 'data:image/svg+xml;base64,' + readFileSync(svg).toString('base64')
  const browser = await chromium.launch({ executablePath, headless: true })
  let frames
  try {
    const page = await browser.newPage()
    const pngs = await page.evaluate(
      async ({ sizes, src }) => {
        const image = new Image()
        image.src = src
        await image.decode()
        return sizes.map((size) => {
          const canvas = document.createElement('canvas')
          canvas.width = canvas.height = size
          canvas.getContext('2d').drawImage(image, 0, 0, size, size)
          return canvas.toDataURL('image/png').split(',')[1]
        })
      },
      { sizes, src },
    )
    frames = pngs.map((png) => Buffer.from(png, 'base64'))
  } finally {
    await browser.close()
  }
  // ICONDIR followed by one 16-byte ICONDIRENTRY for each PNG.
  const header = Buffer.alloc(6 + sizes.length * 16)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(sizes.length, 4)
  let offset = header.length
  for (const [i, size] of sizes.entries()) {
    const entry = 6 + 16 * i
    const frame = frames[i]
    assert.equal(frame.readUInt32BE(16), size)
    assert.equal(frame.readUInt32BE(20), size)
    header[entry] = header[entry + 1] = size % 256
    header.writeUInt16LE(1, entry + 4)
    header.writeUInt16LE(32, entry + 6)
    header.writeUInt32LE(frame.length, entry + 8)
    header.writeUInt32LE(offset, entry + 12)
    offset += frame.length
  }
  writeFileSync(target, Buffer.concat([header, ...frames]))
  return frames
}
