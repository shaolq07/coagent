import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join, extname, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Service } from './service.mjs'
import { discoverAsync } from './registry.mjs'
const dist = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist')
const types = {
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.wasm': 'application/wasm',
  '.ttf': 'font/ttf',
  '.pfb': 'application/octet-stream',
  '.bcmap': 'application/octet-stream',
  '.css': 'text/css',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.svg': 'image/svg+xml',
  '.html': 'text/html; charset=utf-8',
}
export async function serve(data, home, { discoveryInterval = 15_000 } = {}) {
  const service = new Service(data, home, await discoverAsync(home))
  const token = randomBytes(24).toString('hex')
  let origin
  const server = createServer(async (req, res) => {
    const send = (status, body, type = 'application/json; charset=utf-8') => {
      res.writeHead(status, {
        'Content-Type': type,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        'Cross-Origin-Resource-Policy': 'same-origin',
        'Content-Security-Policy':
          "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; img-src 'self' blob:; media-src 'self' blob:; font-src 'self' blob:" +
          (type === 'text/javascript' ? "; script-src 'self' 'wasm-unsafe-eval'" : ''),
      })
      res.end(body)
    }
    try {
      if (req.headers.host !== origin.slice(7) || (req.headers.origin && req.headers.origin !== origin))
        return send(403, '{}')
      const path = req.url.split('?')[0]
      if (path.startsWith('/api/')) {
        if (
          req.method !== 'POST' ||
          req.headers.authorization !== 'Bearer ' + token ||
          !req.headers['content-type']?.startsWith('application/json')
        )
          return send(403, '{}')
        const bufs = []
        let bytes = 0
        for await (const chunk of req) {
          if ((bytes += chunk.length) > 128000) return send(413, '{}')
          bufs.push(chunk)
        }
        const action = path.slice(5)
        // A folder dialog belongs to the page that asked for it. Do not tie
        // running agent jobs to HTTP connection lifetimes.
        const picker = action === 'chooseFolder' ? new AbortController() : null
        if (picker) {
          if (res.destroyed) return
          res.once('close', () => picker.abort())
        }
        const result = await service.api(action, JSON.parse(Buffer.concat(bufs).toString()), picker?.signal)
        if (!res.destroyed) send(200, JSON.stringify(result))
      } else {
        const file = path === '/' ? 'index.html' : path.slice(1)
        const pdf = /^pdf\/(?:build|cmaps|standard_fonts|wasm)\/[\w.-]+\.(?:mjs|js|ttf|pfb|bcmap|wasm)$/.test(
          file,
        )
        if (
          req.method !== 'GET' ||
          (!pdf && !/^((assets\/)?[\w.-]+\.(js|css|woff2?|svg)|index\.html)$/.test(file))
        )
          return send(404, '{}')
        send(200, await readFile(join(dist, file)), types[extname(file)])
      }
    } catch (e) {
      if (res.destroyed) return
      if (e.code === 'ERR_SQLITE_ERROR' && [5, 6].includes(e.errcode & 255))
        return send(503, JSON.stringify({ error: '本机数据库正在使用中，请稍后重试。' }))
      send(
        400,
        JSON.stringify({ error: e.code === 'ENOENT' ? '找不到文件，请检查安装位置或重新构建。' : e.message }),
      )
    }
  })
  server.requestTimeout = 15000
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
  origin = 'http://127.0.0.1:' + server.address().port
  const timer = setInterval(() => {
    if (!service.sync.running) void service.scan()
  }, 45000)
  const discoveryTimer = setInterval(() => {
    // A transient filesystem or database failure leaves the last complete
    // snapshot in place. Retry independently of history imports.
    void service.refreshDiscovery().catch(() => {})
  }, discoveryInterval)
  void service.scan()
  let closed = false
  return {
    url: origin + '/#token=' + token,
    service,
    close() {
      if (closed) return
      closed = true
      clearInterval(timer)
      clearInterval(discoveryTimer)
      server.close()
      server.closeAllConnections()
      service.close()
    },
  }
}
