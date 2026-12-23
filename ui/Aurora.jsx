import React, { useEffect, useRef } from 'react'

// A small, continuous colour field. The native compositor interpolates it at
// window resolution, so large monitors don't need millions of trig calls.
export function Aurora({ dark, running }) {
  const ref = useRef(null)
  useEffect(() => {
    const canvas = ref.current,
      ctx = canvas.getContext('2d', { alpha: false })
    if (!ctx) return
    const w = 216,
      h = 136
    const frame = ctx.createImageData(w, h)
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
  }, [dark, running])
  return <canvas aria-hidden="true" width="216" height="136" ref={ref} className="aurora" />
}

// The refraction field bends the wires under a pointer without moving hit targets.
export function Lens() {
  const ref = useRef(null)
  useEffect(() => {
    const el = ref.current,
      parent = el.parentElement
    let target, position, frame
    const tick = () => {
      if (!target) return
      const dx = target.x - position.x,
        dy = target.y - position.y
      position.x += dx * 0.24
      position.y += dy * 0.24
      el.style.transform = 'translate3d(' + position.x + 'px,' + position.y + 'px,0)'
      if (Math.abs(dx) + Math.abs(dy) > 0.2) frame = requestAnimationFrame(tick)
    }
    function move(e) {
      if (e.pointerType === 'touch') return
      const box = parent.getBoundingClientRect()
      target = { x: e.clientX - box.left, y: e.clientY - box.top }
      position ??= { ...target }
      el.classList.toggle('visible', !e.target.closest('button,input,select,.name,.mapTools'))
      cancelAnimationFrame(frame)
      tick()
    }
    function out() {
      el.classList.remove('visible')
      target = position = null
      cancelAnimationFrame(frame)
    }
    parent.addEventListener('pointermove', move)
    parent.addEventListener('pointerleave', out)
    return () => {
      out()
      parent.removeEventListener('pointermove', move)
      parent.removeEventListener('pointerleave', out)
    }
  }, [])
  return (
    <>
      <svg className="optics" aria-hidden="true" width="0" height="0">
        <defs>
          <linearGradient id="lensX">
            <stop stopColor="#000" />
            <stop offset="1" stopColor="#f00" />
          </linearGradient>
          <linearGradient id="lensY" x1="0" y1="0" x2="0" y2="1">
            <stop stopColor="#000" />
            <stop offset="1" stopColor="#0f0" />
          </linearGradient>
          <rect id="lensRx" width="76" height="76" fill="url(#lensX)" />
          <rect id="lensRy" width="76" height="76" fill="url(#lensY)" />
          <filter id="curvedLens" x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
            <feImage href="#lensRx" result="rx" />
            <feImage href="#lensRy" result="ry" />
            <feBlend in="rx" in2="ry" mode="screen" result="map" />
            <feDisplacementMap
              in="SourceGraphic"
              in2="map"
              scale="-16"
              xChannelSelector="R"
              yChannelSelector="G"
            />
          </filter>
        </defs>
      </svg>
      <div ref={ref} className="lens" aria-hidden="true" />
    </>
  )
}
