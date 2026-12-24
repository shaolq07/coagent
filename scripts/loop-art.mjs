// A parametric double loop. Project the moving normal along the centreline,
// then shade the two passes separately so the near strand crosses the far one.
// Runs once at build time, keeping the site independent of GPU support.
import { deflateSync, crc32 } from 'node:zlib'
import { writeFileSync } from 'node:fs'

const { sin, cos, PI, abs, min, max, pow, sqrt } = Math
const clamp = (t) => max(0, min(1, t))
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * clamp(t))
const light = [249, 254, 255],
  blue = [32, 66, 209],
  deep = [21, 21, 134],
  aqua = [68, 217, 255],
  lilac = [164, 122, 254]
const glow = (x, w) => 1 / (1 + (x / w) ** 2)
function point(t) {
  const a = sin(t),
    x = a * (0.78 + 0.22 * a * a),
    y = -0.444 * sin(2 * t) * (1 - 0.09 * a * a)
  const dx = cos(t) * (0.78 + 0.66 * a * a),
    dy = -0.888 * cos(2 * t) * (1 - 0.09 * a * a) + 0.03996 * sin(2 * t) ** 2
  const length = Math.hypot(dx, dy)
  const r = 0.187 + 0.044 * sin(3 * t + 0.48) + 0.042 * cos(2 * t - 0.8)
  const rot = -0.228
  return {
    x: x * cos(rot) - y * sin(rot),
    y: x * sin(rot) + y * cos(rot),
    nx: (r * (-dy * cos(rot) - dx * sin(rot))) / length,
    ny: (r * (-dy * sin(rot) + dx * cos(rot))) / length,
  }
}
function shade(t, s, angle) {
  const edge = abs(s),
    face = sqrt(max(0, 1 - s * s))
  const twist = sin(2 * t + 0.4)
  const u = angle + 0.66 * twist + 0.12 * cos(3 * t)
  const h = sin(3 * t + 1.5 * u + 0.6)
  const tint = sin(2 * t - 2.5 * u)
  let color = mix(blue, lilac, 0.5 + 0.53 * h)
  color = mix(color, aqua, 0.7 * pow(0.5 + 0.5 * cos(3 * t + 1.7 * u - 1), 2))
  color = mix(color, deep, 0.78 * pow(0.5 + 0.5 * cos(2 * u + 3 * t - 0.2), 4))
  color = mix(color, light, 0.01 + 0.37 * pow(0.5 + 0.5 * sin(4 * t + u - 1), 2))
  // Reflected strip lights on the convex face and internal rim.
  const ridge = u + 0.23 * sin(t + 1.6)
  const ridge2 = angle - 0.45 * sin(3 * t + 0.6)
  color = mix(color, deep, 0.63 * glow(ridge + 0.46, 0.15))
  color = mix(color, light, 0.93 * glow(ridge + 0.18, 0.155) + 0.72 * glow(ridge - 0.98, 0.12))
  color = mix(color, light, 0.78 * glow(ridge2 - 0.63, 0.055) + 0.57 * glow(ridge2 + 0.86, 0.021))
  color = mix(color, [254, 206, 248], 0.52 * glow(ridge2 + 0.72, 0.12) * (0.5 + 0.5 * h))
  color = mix(color, deep, 0.78 * glow(edge - 0.935, 0.041))
  color = mix(color, [195, 246, 255], 0.97 * glow(edge - 0.976, 0.012))
  color = mix(color, light, 0.7 * glow(edge - 0.989, 0.005))
  // Fine filaments run with the glass and fan out near the bends.
  const phase = angle * 112 + 14 * sin(3 * t + u) + 20 * twist
  const lines = pow(0.5 + 0.5 * cos(phase), 9)
  const ribs = 0.11 + 0.73 * pow(0.5 + 0.5 * sin(2 * u + t), 1.5)
  color = mix(color, deep, 0.25 * lines * ribs)
  color = mix(
    color,
    light,
    ribs * (0.52 * pow(0.5 + 0.5 * cos(phase + 1.75), 12) + 0.32 * pow(0.5 + 0.5 * sin(19 * u + t), 20)),
  )
  color = mix(color, light, glow(phase - 30, 0.35) + glow(phase + 21, 0.42) + 0.76 * glow(phase + 54, 0.47))
  if (cos(t) < 0) {
    const depth = glow(sin(t) + 0.04 + 0.04 * s, 0.21)
    color = mix(color, [23, 31, 125], 0.58 * depth)
  }
  return [...color, 255 * (0.91 + 0.055 * edge + 0.035 * tint)]
}
function chunk(id, data) {
  const bytes = Buffer.alloc(data.length + 12)
  bytes.writeUInt32BE(data.length)
  bytes.write(id, 4)
  data.copy(bytes, 8)
  bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4)
  return bytes
}
export function drawLoop(path) {
  const w = 1800,
    h = 1200,
    scale = w / 2.56
  const pixels = Buffer.alloc((w * 4 + 1) * h)
  const stride = w * 4 + 1
  // Draw a triangle strip with vertex colour interpolation in screen space.
  function tri(a, b, c) {
    const dx = b.x - a.x,
      dy = b.y - a.y,
      ex = c.x - a.x,
      ey = c.y - a.y,
      det = dx * ey - dy * ex
    if (abs(det) < 1e-7) return
    const x1 = max(0, Math.ceil(min(a.x, b.x, c.x))),
      x2 = min(w - 1, Math.floor(max(a.x, b.x, c.x)))
    const y1 = max(0, Math.ceil(min(a.y, b.y, c.y))),
      y2 = min(h - 1, Math.floor(max(a.y, b.y, c.y)))
    for (let y = y1; y <= y2; y++)
      for (let x = x1; x <= x2; x++) {
        const u = ((x - a.x) * ey - (y - a.y) * ex) / det,
          v = (dx * (y - a.y) - dy * (x - a.x)) / det
        if (u < 0 || v < 0 || u + v > 1) continue
        const at = y * stride + x * 4 + 1
        for (let k = 0; k < 4; k++)
          pixels[at + k] = (a.c[k] * (1 - u - v) + b.c[k] * u + c.c[k] * v + 0.5) | 0
      }
  }
  let last
  for (let i = 0; i <= 1040; i++) {
    const t = PI / 2 + (2 * PI * i) / 1040,
      p = point(t),
      row = []
    for (let j = 0; j <= 320; j++) {
      const angle = (j / 320 - 0.5) * PI,
        s = sin(angle)
      const a = {
        x: w / 2 + scale * (p.x + s * p.nx),
        y: h / 2 + scale * (p.y + s * p.ny),
        c: shade(t, s, angle),
      }
      if (j && last) {
        tri(last[j - 1], row[j - 1], a)
        tri(last[j - 1], last[j], a)
      }
      row.push(a)
    }
    last = row
  }
  // PNG Sub prediction keeps the smooth highlights small without losing detail.
  for (let y = 0; y < h; y++) {
    const row = y * stride
    for (let x = stride - 1; x >= 5; x--) pixels[row + x] = (pixels[row + x] - pixels[row + x - 4]) & 255
    pixels[row] = 1
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(w)
  head.writeUInt32BE(h, 4)
  head[8] = 8
  head[9] = 6
  writeFileSync(
    path,
    Buffer.concat([
      Buffer.from('89504e470d0a1a0a', 'hex'),
      chunk('IHDR', head),
      chunk('IDAT', deflateSync(pixels)),
      chunk('IEND', Buffer.alloc(0)),
    ]),
  )
}
