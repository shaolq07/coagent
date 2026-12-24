import { readFileSync } from 'node:fs'
import { pdfAssets } from './scripts/pdf-assets.mjs'

export default {
  build: { assetsInlineLimit: 0 },
  plugins: [
    {
      name: 'local-pdf-viewer',
      generateBundle() {
        for (const { fileName, path } of pdfAssets)
          this.emitFile({ type: 'asset', fileName, source: readFileSync(path) })
      },
    },
  ],
}
