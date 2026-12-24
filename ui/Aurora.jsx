import React, { useEffect, useRef } from 'react'

// A small, continuous colour field. The native compositor interpolates it at
// window resolution, so large monitors don't need millions of trig calls.
export function Aurora({ dark, running, field }) {
  const ref = useRef(null)
  useEffect(() => {
    const canvas = ref.current,
      ctx = canvas.getContext('2d', { alpha: false })
    if (!ctx) return
    const w = 216,
      h = 136
    const frame = ctx.createImageData(w, h)
    // The glass samples exactly this frame, including when motion is paused.
    Object.assign(field.current, { canvas, frame, dark })
    const palette = dark
      ? [
          [9, 12, 31],
          [27, 27, 72],
          [70, 65, 165],
          [133, 129, 249],
          [164, 228, 247],
          [99, 113, 226],
          [38, 42, 100],
          [12, 15, 34],
        ]
      : [
          [178, 191, 247],
          [211, 213, 255],
          [240, 232, 255],
          [255, 247, 235],
          [249, 252, 255],
          [177, 230, 248],
          [168, 193, 249],
          [207, 204, 255],
        ]
    let time = 0,
      prior = 0,
      handle
    const xs = new Float32Array(w),
      ys = new Float32Array(h)
    function draw(t) {
      let k = 0
      const centre = 0.46 + 0.14 * Math.sin(t * 0.54)
      const drift = 0.5 + 0.31 * Math.cos(t * 0.37)
      const tint = 0.5 + 0.5 * Math.cos(t * 0.65)
      for (let x = 0; x < w; x++)
        xs[x] = 0.18 * Math.sin((x / w) * 5.7 + t * 0.67) + 0.07 * Math.sin((x / w) * 9.5 - t * 0.4)
      for (let y = 0; y < h; y++) ys[y] = 0.17 * Math.cos((y / h) * 5.3 - t * 0.51)
      for (let y = 0; y < h; y++) {
        const v = y / h
        for (let x = 0; x < w; x++) {
          const u = x / w
          const a = v - centre - xs[x] + 0.31 * (u - 0.5) + ys[y] * 0.46
          const b = u - drift + ys[y]
          const c = 3.6 + 5.7 * a + 1.26 * Math.sin(5 * b + a * 2 + t * 0.32)
          const n = Math.max(0, Math.min(6.999, c))
          const lo = n | 0,
            p = n - lo,
            m = p * p * (3 - 2 * p)
          const f = palette[lo],
            g = palette[lo + 1]
          const violet = Math.max(0, 1 - (b * b * 6 + a * a * 7)) * tint
          frame.data[k++] = f[0] + (g[0] - f[0]) * m + violet * (dark ? 45 : 32)
          frame.data[k++] = f[1] + (g[1] - f[1]) * m - violet * 18
          frame.data[k++] = f[2] + (g[2] - f[2]) * m + violet * 13
          frame.data[k++] = 255
        }
      }
      ctx.putImageData(frame, 0, 0)
      field.current.repaint?.()
    }
    function tick(now) {
      if (now - prior >= 47) {
        if (prior) time += Math.min(now - prior, 100) / 1000
        draw(time * 0.53)
        prior = now
      }
      handle = requestAnimationFrame(tick)
    }
    function schedule() {
      cancelAnimationFrame(handle)
      prior = 0
      if (running && !document.hidden) handle = requestAnimationFrame(tick)
    }
    draw(0)
    schedule()
    document.addEventListener('visibilitychange', schedule)
    return () => {
      cancelAnimationFrame(handle)
      document.removeEventListener('visibilitychange', schedule)
    }
  }, [dark, running, field])
  return <canvas aria-hidden="true" width="216" height="136" ref={ref} className="aurora" />
}
