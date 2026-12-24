// Normal and centre of each glass cross-section, shared with the static poster.
const { sin, cos } = Math
export function point(t) {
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
