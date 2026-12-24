import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

// Pin the renderer, worker, glyph tables and font fallbacks to the same
// installed PDF.js version. Only these assets may enter a portable build.
const root = join(import.meta.dirname, '../node_modules/pdfjs-dist')
const sets = {
  build: /^pdf(?:\.worker|\.renderer)?\.min\.mjs$/,
  cmaps: /^[\w-]+\.bcmap$/,
  standard_fonts: /^[\w-]+\.(?:pfb|ttf)$/,
  wasm: /^(?:(?:openjpeg|jbig2|qcms_bg)\.wasm|(?:openjpeg|jbig2)_nowasm_fallback\.js)$/,
}
export const pdfAssets = []
export const pdfNotices = []
for (const [dir, pattern] of Object.entries(sets)) {
  for (const name of readdirSync(join(root, dir))) {
    const path = join(root, dir, name)
    if (pattern.test(name)) pdfAssets.push({ fileName: 'pdf/' + dir + '/' + name, path })
    if (/^LICENSE/.test(name))
      pdfNotices.push('pdfjs-dist/' + dir + '/' + name + '\n' + readFileSync(path, 'utf8'))
  }
}
