#version 300 es
// Adapted from liquid-glass-surfaces 0.1.0-rc.0, glass/renderer.js (Apache-2.0).
// Copyright 2026 Kyant, Copyright 2025 Kyant (AndroidLiquidGlass).
// A stationary rectangular rim with Aurora as its source, without the tab layers.
precision highp float;
uniform sampler2D backdrop;
uniform vec2 size;
uniform vec4 source;
uniform float radius;
uniform float night;
in vec2 point;
out vec4 color;

float sdRR(vec2 p, vec2 b, float r) {
  vec2 d = abs(p) - b + vec2(r);
  return min(max(d.x, d.y), 0.) + length(max(d, 0.)) - r;
}

vec2 gradRR(vec2 p, vec2 b, float r) {
  vec2 d = abs(p) - b + vec2(r);
  if (d.x >= 0. || d.y >= 0.) return sign(p) * normalize(max(d, 0.) + 1e-6);
  float gx = step(d.y, d.x);
  return sign(p) * vec2(gx, 1. - gx);
}

vec2 lensOffset(float depth, vec2 normal, float height, float amount) {
  float x = max(0., 1. - depth / height);
  return normal * amount * (1. - sqrt(max(0., 1. - x * x)));
}

vec3 vibrancy(vec3 c, float saturation) {
  float l = dot(c, vec3(.2126, .7152, .0722));
  return clamp(mix(vec3(l), c, saturation), 0., 1.);
}

void main() {
  vec2 halfSize = size * .5;
  vec2 local = point - halfSize;
  float depth = max(0., -sdRR(local, halfSize, radius));
  vec2 normal = gradRR(local, halfSize, radius);
  vec2 offset = lensOffset(depth, normal, 23., -min(195., min(size.x, size.y) * .25));
  vec2 uv = (point + source.xy + offset) / source.zw;
  vec3 glass = vibrancy(texture(backdrop, uv).rgb, 1.24);
  glass *= mix(1., .68, night);

  // Roll the reflection off quickly enough to leave the reading area clear.
  float facing = abs(dot(normal, normalize(vec2(.8, 1.))));
  vec2 fromCorner = halfSize - abs(local);
  float corner = exp(-length(fromCorner) / (radius * 2.8));
  float shine = (.25 + .75 * facing * facing) * (.58 + corner) * exp(-depth * .48);
  float lip = (depth - 4.2) / 1.9;
  glass *= 1. - exp(-lip * lip) * mix(.12, .28, night);
  glass = mix(glass, vec3(1.), min(1., shine));
  float alpha = .72 * exp(-depth * .135) * (1. - smoothstep(15., 23., depth)) + .22 * shine;
  color = vec4(glass * alpha, alpha);
}
