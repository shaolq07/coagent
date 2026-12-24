import { point } from './loop-geometry.js'

// The glass poster and this travelling reflection share a swept cross-section.
// Arc length keeps the light moving at one speed around both bends.
const slices = 640
const strip = new Float32Array((slices + 1) * 2 * 5)
function makeStrip() {
  let last,
    length = 0,
    k = 0
  for (let i = 0; i <= slices; i++) {
    const t = Math.PI * (0.5 + (2 * i) / slices)
    const p = point(t)
    if (last) length += Math.hypot(p.x - last.x, p.y - last.y)
    for (const s of [-1, 1]) {
      strip[k++] = (p.x + s * p.nx) / 1.28
      strip[k++] = (-1.5 * (p.y + s * p.ny)) / 1.28
      strip[k++] = length
      strip[k++] = s
      strip[k++] = t
    }
    last = p
  }
  for (let i = 2; i < strip.length; i += 5) strip[i] /= length
}
const vertex = `#version 300 es
layout(location=0) in vec2 position;
layout(location=1) in vec3 surface;
out vec3 uv;
void main() {
  uv = surface;
  gl_Position = vec4(position, 0., 1.);
}`

const fragment = `#version 300 es
precision highp float;
in vec3 uv;
uniform float time;
uniform vec2 impulse;
uniform vec3 pointer;
out vec4 light;
float ridge(float x, float width) {
  x /= width;
  return 1. / (1. + x*x);
}
float sweep(float p, float width) {
  return ridge(fract(p + .5) - .5, width);
}
void main() {
  float t = uv.z, s = uv.y;
  float a = asin(clamp(s,-1.,1.));
  float twist = sin(2.*t+.4);
  float face = a + .66*twist + .12*cos(3.*t);
  float spec = face + .23*sin(t+1.6);
  float flow = uv.x - time / 8.4 + .014 * face;
  float wake = sweep(flow-.073, .065) + .83*sweep(flow-.574, .073);
  float sheen = sweep(flow-.060, .030) + .76*sweep(flow-.556, .026);
  float glint = ridge(spec+.11-.06*cos(6.283*flow), .087);
  float seam = ridge(a-.45*sin(3.*t+.6)-.50, .026);
  float thread = a*112. + 14.*sin(3.*t+face) + 20.*twist;
  // Remove subpixel filaments at the silhouette and on small screens.
  float detail = 1.-smoothstep(1.3,3.05,fwidth(thread));
  float fibre = mix(.14,pow(.5+.5*cos(thread+1.75), 5.),detail);
  float caustic = ridge(spec-.33+.21*cos(12.566*flow), .22);
  float trail = sweep(flow+.045+.013*s, .092);
  float pulse = sweep(uv.x-impulse.x-impulse.y*.22, .048) * max(0.,1.-impulse.y*.62);
  vec2 d = (gl_FragCoord.xy-pointer.xy)/max(pointer.z,1.);
  float touch = exp(-dot(d,d)*2.);
  float blu = wake*(.17 + .40*caustic) + trail*(.10+.16*fibre) + .22*touch;
  float white = sheen*(.19+.8*glint+.90*seam+.24*fibre)
              + wake*(.48*ridge(abs(s)-.91,.018)+.09*fibre)
              + (touch+pulse)*(.13+.31*seam+.24*glint+.18*fibre);
  float far = cos(t) < 0. ? 1.-.86*ridge(sin(t)+.04+.04*s,.21) : 1.;
  float alpha = min(.9, blu+white)*far*(1.-smoothstep(.95,1.,abs(s)));
  vec3 tint = mix(vec3(.42,.89,1.),vec3(.74,.62,1.),.5+.5*sin(6.283*flow+1.3*face));
  light = vec4(mix(tint,vec3(.99,1.,1.),clamp(white*1.8,0.,1.))*alpha,alpha);
}`

const canvas = document.querySelector('.glints')
const reduce = matchMedia('(prefers-reduced-motion: reduce)')
const hero = document.querySelector('.hero')
// With hardware acceleration disabled, trace two narrow reflections on the
// same mesh. Erase the rear strand at the crossing before drawing the front.
function canvasRenderer() {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  function vertex(i, s) {
    const k = i * 10,
      m = 0.5 * (1 + s)
    const x = strip[k] * (1 - m) + strip[k + 5] * m
    const y = strip[k + 1] * (1 - m) + strip[k + 6] * m
    return [(1 + x) * 450, (1 - y) * 300]
  }
  const cut = new Path2D()
  for (let i = 406; i <= 554; i++) cut.lineTo(...vertex(i, -1))
  for (let i = 554; i >= 406; i--) cut.lineTo(...vertex(i, 1))
  cut.closePath()
  const tracks = [-0.26, 0.43].map((s) =>
    Array.from({ length: slices + 1 }, (_, i) => vertex(i, s - 0.18 * Math.sin(2 * strip[i * 10 + 4] + 0.4))),
  )
  return () => {
    ctx.setTransform(canvas.width / 900, 0, 0, canvas.height / 600, 0, 0)
    ctx.clearRect(0, 0, 900, 600)
    ctx.lineCap = 'round'
    for (let i = 0; i < slices; i += 4) {
      if (i === slices / 2) {
        ctx.globalAlpha = 1
        ctx.globalCompositeOperation = 'destination-out'
        ctx.fill(cut)
        ctx.globalCompositeOperation = 'source-over'
      }
      const phase = strip[10 * i + 2] - elapsed / 8.4
      const light = Math.pow(Math.max(0, Math.cos(4 * Math.PI * phase)), 4)
      const tap =
        Math.max(0, 1 - (elapsed - pressed) * 0.7) *
        Math.pow(
          Math.max(0, Math.cos(2 * Math.PI * (strip[10 * i + 2] - origin - (elapsed - pressed) * 0.22))),
          14,
        )
      const strength = Math.min(1, light + tap)
      if (strength < 0.01) continue
      for (const [j, track] of tracks.entries()) {
        ctx.beginPath()
        ctx.moveTo(...track[i])
        for (let k = i + 1; k <= i + 4; k++) ctx.lineTo(...track[k])
        ctx.globalAlpha = (0.56 - 0.2 * j) * strength
        ctx.lineWidth = (0.5 + strength) * (j ? 1.2 : 2.6)
        ctx.strokeStyle = j ? '#a2efff' : '#fff'
        ctx.stroke()
      }
    }
  }
}
function renderer() {
  makeStrip()
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    depth: false,
    antialias: true,
    powerPreference: 'low-power',
  })
  if (!gl) return canvasRenderer()
  const program = gl.createProgram()
  for (const [type, code] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ]) {
    const shader = gl.createShader(type)
    gl.shaderSource(shader, code)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
    gl.deleteShader(shader)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return
  gl.useProgram(program)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, strip, gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0)
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 20, 0)
  gl.enableVertexAttribArray(1)
  gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 20, 8)
  const uniform = (name) => gl.getUniformLocation(program, name)
  const time = uniform('time'),
    pointer = uniform('pointer'),
    impulse = uniform('impulse')
  // Draw far to near, replacing the far reflection even under transparent areas.
  gl.disable(gl.BLEND)
  return () => {
    gl.viewport(0, 0, canvas.width, canvas.height)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.uniform1f(time, elapsed)
    gl.uniform2f(impulse, origin, elapsed - pressed)
    gl.uniform3f(pointer, x * canvas.width, y * canvas.height, canvas.width * 0.17)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, strip.length / 5)
  }
}

let visible = false,
  resize = true,
  lost = false,
  frame = 0,
  last = 0,
  elapsed = 0
let x = -1,
  y = -1,
  origin = 0,
  pressed = -10,
  draw
function paint() {
  if (resize) {
    const width = Math.min(1500, Math.round(canvas.parentElement.clientWidth * Math.min(devicePixelRatio, 2)))
    canvas.width = width
    canvas.height = Math.round(width / 1.5)
    resize = false
  }
  draw()
}
function tick(now) {
  const delta = now - last
  if (delta >= 1000 / 61) {
    elapsed += Math.min(68, delta) * 0.001
    last = now
    paint()
  }
  frame = requestAnimationFrame(tick)
}
function sync() {
  const active = visible && !document.hidden && !reduce.matches && !lost
  cancelAnimationFrame(frame)
  if (active && draw === undefined) draw = renderer() || null
  canvas.hidden = !active || !draw
  if (!canvas.hidden) {
    last = performance.now()
    paint()
    frame = requestAnimationFrame(tick)
  }
}
function track(event) {
  if (canvas.hidden) return
  const box = canvas.getBoundingClientRect()
  x = (event.clientX - box.left) / box.width
  y = 1 - (event.clientY - box.top) / box.height
}
hero.addEventListener('pointermove', track)
hero.addEventListener('pointerleave', () => {
  x = y = -1
})
hero.addEventListener('pointerdown', (event) => {
  if (canvas.hidden || event.target.closest('a, button')) return
  track(event)
  let best = 0.072
  for (let i = 0; i < strip.length; i += 10) {
    const dx = (strip[i] + strip[i + 5]) * 0.5 - (2 * x - 1)
    const dy = (strip[i + 1] + strip[i + 6]) * 0.5 - (2 * y - 1)
    const distance = dx * dx + dy * dy * 0.444
    if (distance < best) {
      origin = strip[i + 2]
      best = distance
      pressed = elapsed
    }
  }
})
canvas.addEventListener('webglcontextlost', (event) => {
  event.preventDefault()
  lost = true
  sync()
})
canvas.addEventListener('webglcontextrestored', () => {
  draw = undefined
  lost = false
  resize = true
  sync()
})
document.addEventListener('visibilitychange', sync)
reduce.addEventListener('change', sync)
new ResizeObserver(() => {
  resize = true
}).observe(canvas.parentElement)
new IntersectionObserver(([entry]) => {
  visible = entry.isIntersecting
  sync()
}).observe(canvas.parentElement)
