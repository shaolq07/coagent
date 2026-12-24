import React, { useEffect, useRef } from 'react'
import { Squircle } from 'liquid-glass-surfaces/react'
import 'liquid-glass-surfaces/styles.css'
import refraction from './frame.frag?raw'

// A hollow strip along the four edges. Text and controls stay on a separate
// DOM layer and the GPU never needs to shade the middle of the workspace.
const vertex = `#version 300 es
uniform vec2 size;
out vec2 point;
void main() {
  const vec2 corners[5] = vec2[5](vec2(0,0),vec2(1,0),vec2(1,1),vec2(0,1),vec2(0,0));
  vec2 inset = min(vec2(44.), size * .5) * float(gl_VertexID % 2);
  point = mix(inset, size - inset, corners[gl_VertexID / 2]);
  gl_Position = vec4((point / size * 2. - 1.) * vec2(1., -1.), 0., 1.);
}`

function renderEdges(canvas, field) {
  const gl = canvas.getContext('webgl2', { antialias: false, depth: false })
  if (!gl) return
  const program = gl.createProgram()
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, refraction],
  ]) {
    const shader = gl.createShader(type)
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
    gl.deleteShader(shader)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program)
    return
  }
  gl.useProgram(program)
  const uniform = (name) => gl.getUniformLocation(program, name)
  const size = uniform('size'),
    source = uniform('source'),
    night = uniform('night'),
    radius = uniform('radius')
  const texture = gl.createTexture()
  gl.bindTexture(gl.TEXTURE_2D, texture)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, field.frame.width, field.frame.height)

  function paint() {
    if (!canvas.width || !canvas.height) return
    const box = canvas.getBoundingClientRect()
    const bg = field.canvas.getBoundingClientRect()
    if (!box.width || !box.height || !bg.width || !bg.height) return
    gl.uniform4f(source, box.left - bg.left, box.top - bg.top, bg.width, bg.height)
    gl.uniform1f(night, Number(field.dark))
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, field.frame)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 10)
  }
  const resize = new ResizeObserver(() => {
    const { width, height } = canvas.getBoundingClientRect()
    if (!width || !height) return
    // Keep GPU memory bounded on 4K screens and very long mobile layouts.
    const scale = Math.min(
      devicePixelRatio,
      1.5,
      2400 / Math.max(width, height),
      Math.sqrt(2e6 / (width * height)),
    )
    canvas.width = Math.max(1, Math.round(width * scale))
    canvas.height = Math.max(1, Math.round(height * scale))
    gl.viewport(0, 0, canvas.width, canvas.height)
    gl.uniform2f(size, width, height)
    gl.uniform1f(radius, parseFloat(getComputedStyle(canvas).getPropertyValue('--continuous-corner-radius')))
    paint()
    canvas.dataset.ready = ''
  })
  resize.observe(canvas)
  field.repaint = paint
  return () => {
    resize.disconnect()
    delete field.repaint
    delete canvas.dataset.ready
    gl.useProgram(null)
    gl.deleteTexture(texture)
    gl.deleteProgram(program)
  }
}

export function WorkspaceFrame({ active, field, children }) {
  const ref = useRef(null)
  useEffect(() => {
    const canvas = ref.current
    if (!active || !canvas || !field.current.frame) return
    const simple = matchMedia('(prefers-reduced-transparency: reduce), (forced-colors: active)')
    let dispose
    const stop = () => {
      dispose?.()
      dispose = undefined
    }
    const start = () => {
      stop()
      if (!simple.matches) dispose = renderEdges(canvas, field.current)
    }
    const lost = (event) => {
      event.preventDefault()
      stop()
    }
    canvas.addEventListener('webglcontextlost', lost)
    canvas.addEventListener('webglcontextrestored', start)
    simple.addEventListener('change', start)
    start()
    return () => {
      stop()
      simple.removeEventListener('change', start)
      canvas.removeEventListener('webglcontextlost', lost)
      canvas.removeEventListener('webglcontextrestored', start)
    }
  }, [active, field])
  const content = <main>{children}</main>
  if (!active) return content
  return (
    <Squircle className="workspaceFrame" clip>
      <canvas className="frameRefraction" ref={ref} aria-hidden="true" />
      {content}
    </Squircle>
  )
}
