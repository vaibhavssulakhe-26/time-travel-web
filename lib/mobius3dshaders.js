// GLSL ES 1.00 (WebGL 1) shader sources for the 3D Moebius view. Kept conservative so they compile everywhere.
// Programs: STRIP (the solid ribbon: lighting, reflections, travelling light, glowing edges), POINTS (soft glow sprites for
// nodes, comets and background particles) and LINES (links between connected pages).
const PREC = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
`;

export const STRIP_VS = `
attribute vec3 aPos;
attribute vec3 aNormal;
attribute vec3 aUV;
uniform mat4 uVP;
varying vec3 vPos;
varying vec3 vNormal;
varying vec3 vUV;
void main() {
  vPos = aPos;
  vNormal = aNormal;
  vUV = aUV;
  gl_Position = uVP * vec4(aPos, 1.0);
}
`;

// A thin translucent glass ribbon: dark body, a glowing rim along both long edges, a faint grid (a rung every 15 degrees of the
// ring and fine lines along the ribbon), a reflection sheen, and a bright pulse at the focused page's place on the ring.
export const STRIP_FS = PREC + `
uniform vec3 uEye;
uniform vec3 uLight;
uniform float uTime;
uniform float uFocusU;
uniform float uGlow;
uniform vec3 uColA;
uniform vec3 uColB;
uniform vec3 uCyan;
uniform vec3 uAmber;
varying vec3 vPos;
varying vec3 vNormal;
varying vec3 vUV;

void main() {
  vec3 V = normalize(uEye - vPos);
  vec3 N = normalize(vNormal);
  if (dot(N, V) < 0.0) { N = -N; }
  vec3 L = normalize(uLight - vPos);
  vec3 H = normalize(L + V);
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float fres = pow(1.0 - ndv, 2.5);
  float diff = max(dot(N, L), 0.0);
  float spec = pow(max(dot(N, H), 0.0), 90.0);

  float drift = 0.5 + 0.5 * sin(vUV.x + 0.6);
  vec3 base = mix(uColA, uColB, drift);

  float across = abs(vUV.z);
  float rim = smoothstep(0.80, 1.0, across);
  float centre = 1.0 - smoothstep(0.0, 0.05, across);

  float fu = fract(vUV.x * 3.8197186);
  float rung = 1.0 - smoothstep(0.0, 0.05, min(fu, 1.0 - fu));
  float fp = abs(across - 0.5);
  float rail = 1.0 - smoothstep(0.0, 0.03, fp);

  float d = abs(mod(vUV.x - uFocusU + 3.14159265, 6.2831853) - 3.14159265);
  float pulse = exp(-d * d * 10.0) * uGlow;
  float flow = 0.5 + 0.5 * sin(vUV.x * 18.0 - uTime * 1.2);

  vec3 col = base * (0.35 + 0.65 * diff);
  col += mix(uCyan, uAmber, drift * 0.6) * rim * (0.9 + 0.5 * flow);
  col += uCyan * (rung * 0.35 + rail * 0.18 + centre * 0.12);
  col += vec3(1.0, 0.97, 0.9) * spec * 0.8;
  col += uCyan * fres * 0.5;
  col += uCyan * pulse * (0.5 + 0.3 * flow);
  col = col / (1.0 + col * 0.45);

  float alpha = 0.34 + 0.45 * fres + 0.55 * rim + 0.25 * rung + 0.3 * pulse;
  gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.95));
}
`;

export const POINTS_VS = `
attribute vec3 aPos;
attribute vec4 aColor;
attribute vec2 aSizePhase;
uniform mat4 uVP;
uniform float uScale;
uniform float uTime;
uniform float uTwinkle;
varying vec4 vColor;
void main() {
  vec4 p = uVP * vec4(aPos, 1.0);
  gl_Position = p;
  float tw = 1.0 - uTwinkle * (0.5 + 0.5 * sin(uTime * 1.3 + aSizePhase.y));
  gl_PointSize = clamp(aSizePhase.x * uScale / max(p.w, 0.1), 1.0, 96.0);
  vColor = vec4(aColor.rgb, aColor.a * tw);
}
`;

export const POINTS_FS = PREC + `
varying vec4 vColor;
void main() {
  vec2 c = gl_PointCoord - vec2(0.5);
  float d = length(c) * 2.0;
  if (d > 1.0) discard;
  float a = (1.0 - d);
  a = a * a;
  gl_FragColor = vec4(vColor.rgb * (0.7 + 0.8 * a), vColor.a * a);
}
`;

export const LINES_VS = `
attribute vec3 aPos;
attribute vec4 aColor;
uniform mat4 uVP;
varying vec4 vColor;
void main() {
  gl_Position = uVP * vec4(aPos, 1.0);
  vColor = aColor;
}
`;

export const LINES_FS = PREC + `
varying vec4 vColor;
void main() {
  gl_FragColor = vColor;
}
`;
