import React, { useEffect, useState, useRef } from 'react'

export function useReducedMotion() {
  const [reduced, set] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches)
  useEffect(() => {
    const q = matchMedia('(prefers-reduced-motion: reduce)')
    const listen = () => set(q.matches)
    q.addEventListener('change', listen)
    return () => q.removeEventListener('change', listen)
  }, [])
  return reduced
}

// Draw at most 28 frames a second. Hidden windows and scrolled-out panels
// don't need a clock. The reduced-motion version is one still drawing.
export function FlowField({ running, rail = false }) {
  const ref = useRef(null)
  useEffect(() => {
    const canvas = ref.current,
      ctx = canvas.getContext('2d')
    if (!ctx) return
    let w = 0,
      h = 0,
      frame = 0,
      prior = 0,
      elapsed = 0,
      visible = false
    function draw() {
      ctx.clearRect(0, 0, w, h)
      const t = elapsed / 1000
      const rows = rail ? 15 : 24
      for (let i = 0; i < rows; i++) {
        const p = i / (rows - 1)
        const depth = Math.sin(p * Math.PI)
        ctx.beginPath()
        const n = rail ? 60 : 112
        for (let j = 0; j <= n; j++) {
          const u = j / n,
            x = w * u
          // Two gentle crests pass in opposite directions. The bundle narrows
          // near the centre of the map so the agent wires stay easy to trace.
          const spread = rail ? 0.2 : 0.17 + 0.23 * Math.abs(2 * u - 1)
          const centre = rail ? 0.73 - 0.22 * u : 0.62
          const wave =
            Math.sin(u * 6.5 - 0.85 * t + 1.55 * p) * 0.12 + Math.sin(u * 9.4 + 0.54 * t - 2.4 * p) * 0.064
          const y = h * (centre + (p - 0.5) * spread + wave + 0.04 * Math.cos(3.9 * u + 0.43 * t + p))
          if (!j) ctx.moveTo(x, y)
          else ctx.lineTo(x, y)
        }
        ctx.lineWidth = 0.9
        ctx.strokeStyle =
          'rgba(36,' +
          (118 + Math.round(20 * p)) +
          ',148,' +
          (rail ? 0.04 + 0.065 * depth : 0.045 + 0.09 * depth) +
          ')'
        ctx.stroke()
      }
    }
    function tick(time) {
      if (time - prior >= 35) {
        if (prior) elapsed += Math.min(time - prior, 65)
        prior = time
        draw()
      }
      frame = requestAnimationFrame(tick)
    }
    function schedule() {
      cancelAnimationFrame(frame)
      prior = 0
      if (running && !document.hidden && visible && w && h) frame = requestAnimationFrame(tick)
    }
    const size = new ResizeObserver(() => {
      w = canvas.clientWidth
      h = canvas.clientHeight
      const dpi = Math.min(window.devicePixelRatio || 1, 1.75)
      canvas.width = Math.round(w * dpi)
      canvas.height = Math.round(h * dpi)
      ctx.setTransform(dpi, 0, 0, dpi, 0, 0)
      draw()
      schedule()
    })
    const view = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      schedule()
    })
    view.observe(canvas)
    size.observe(canvas)
    document.addEventListener('visibilitychange', schedule)
    return () => {
      size.disconnect()
      view.disconnect()
      cancelAnimationFrame(frame)
      document.removeEventListener('visibilitychange', schedule)
    }
  }, [running, rail])
  return <canvas aria-hidden="true" className={'flowField' + (rail ? ' railFlow' : '')} ref={ref} />
}

const paths = [
  ['M190 39 H308 C390 39 365 90 450 90 H500', 'M230 29 V56 Q230 90 320 90 H500'],
  ['M810 39 H692 C610 39 635 90 550 90 H500', 'M770 29 V56 Q770 90 680 90 H500'],
  ['M190 141 H308 C390 141 365 90 450 90 H500', 'M230 151 V124 Q230 90 320 90 H500'],
  ['M810 141 H692 C610 141 635 90 550 90 H500', 'M770 151 V124 Q770 90 680 90 H500'],
  ['M190 90 H500', 'M175 90 H500'],
  ['M810 90 H500', 'M825 90 H500'],
]
export function Wires({ members, clients }) {
  return (
    <svg className="circuit" viewBox="0 0 1000 180" preserveAspectRatio="none" aria-hidden="true">
      {paths.slice(0, clients.length).map(([wide, small], i) => {
        const linked = members.includes(clients[i].id)
        return (
          <g key={clients[i].id} className={linked ? 'linked' : ''}>
            <path className={'wire' + (linked ? ' selected' : '')} pathLength="100" d={wide} />
            <path className={'wireSmall' + (linked ? ' selected' : '')} pathLength="100" d={small} />
            {linked && (
              <>
                <path className="pulse wide" pathLength="100" d={wide} />
                <path className="pulse narrow" pathLength="100" d={small} />
              </>
            )}
          </g>
        )
      })}
    </svg>
  )
}

export function tap(e) {
  const el = e.target.closest('button, .option, .agent')
  if (
    !el ||
    el.disabled ||
    el.classList.contains('blocked') ||
    el.closest('.motionOff') ||
    el.matches('.scrim')
  )
    return
  if (e.type === 'keydown' && (e.repeat || !['Enter', ' '].includes(e.key))) return
  if (e.type === 'pointerdown' && (e.button !== 0 || !e.isPrimary)) return
  const row = el.matches('.option,.agent'),
    node = el.classList.contains('node')
  const anim = el.getAnimations().find((a) => a.id === 'press-feedback')
  anim?.cancel()
  const frames = row
    ? [{ backgroundColor: 'rgba(23,108,121,.11)' }, { backgroundColor: 'rgba(23,108,121,0)' }]
    : [1, 0.947, 1.018, 1].map((s, i) => ({
        offset: [0, 0.23, 0.69, 1][i],
        transform: (node ? 'translate(-50%, -50%) ' : '') + 'scale(' + s + ')',
      }))
  el.animate(frames, { duration: row ? 450 : 310, easing: 'ease-out', id: 'press-feedback' })
}
