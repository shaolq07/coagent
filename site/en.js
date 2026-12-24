'use strict'

const theme = document.querySelector('.theme')
const root = document.documentElement
const canvas = document.getElementById('field')

function paintTheme() {
  const dark = root.dataset.theme === 'dark'
  theme.setAttribute('aria-label', dark ? 'Switch to light mode' : 'Switch to dark mode')
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const { width, height } = canvas
  ctx.clearRect(0, 0, width, height)
  ctx.save()
  ctx.scale(width, height)
  for (const [x, y, color] of [
    [0.05, 0.06, dark ? '#191d42' : '#e1e7ff'],
    [0.85, 0.14, dark ? '#352860' : '#e7deff'],
    [0.92, 0.74, dark ? '#16426b' : '#c7e6ff'],
  ]) {
    const wash = ctx.createRadialGradient(x, y, 0, x, y, 0.59)
    wash.addColorStop(0, color)
    wash.addColorStop(1, color + '00')
    ctx.fillStyle = wash
    ctx.fillRect(0, 0, 1, 1)
  }
  ctx.restore()
}

theme.hidden = false
theme.onclick = () => {
  root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark'
  paintTheme()
  try {
    localStorage.setItem('coagent-site-theme', root.dataset.theme)
  } catch {}
}
paintTheme()

if ('IntersectionObserver' in window && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue
      entry.target.classList.add('arrived')
      observer.unobserve(entry.target)
    }
  })
  for (const el of document.querySelectorAll('.pair > div, #setup ol')) observer.observe(el)
}
