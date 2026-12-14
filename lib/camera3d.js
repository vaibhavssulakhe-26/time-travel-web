// Small pure helpers for the Strip's 3D feel: a camera orbit that follows the timeline position, a floating bob and
// depth shadow for memory nodes, light trails along the links between connected pages, and touch parallax.
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const finite = (v, d = 0) => (Number.isFinite(v) ? v : d);

// ---- camera orbit: the camera swings slowly around the ribbon as you travel from the oldest to the newest page.
// progress 0..1 along the timeline. Yaw is 0 at both ends and at the middle, so the rest view never moves.
export const ORBIT_YAW = 0.14, ORBIT_PITCH = 0.05;
export function orbitFor(progress) {
  const a = clamp(finite(progress, 0.5), 0, 1) * 2 * Math.PI;
  return { yaw: ORBIT_YAW * Math.sin(a), pitch: ORBIT_PITCH * Math.sin(a * 2) * 0.5 };
}
// Manual orbit while Alt is held and the pointer is dragged: pixels moved -> radians, bounded.
export const MAX_ORBIT_YAW = 0.6, MAX_ORBIT_PITCH = 0.35;
export const manualOrbit = (dx, dy) => ({ yaw: clamp(finite(dx) * 0.004, -MAX_ORBIT_YAW, MAX_ORBIT_YAW), pitch: clamp(finite(dy) * 0.003, -MAX_ORBIT_PITCH, MAX_ORBIT_PITCH) });

// ---- memory nodes with depth: a slow bob (px) that differs per node, smaller for far nodes (fade 0..1), and a soft shadow.
export function bobFor(tSec, index, fade = 1, amp = 2.4) {
  return Math.sin(finite(tSec) * 1.15 + finite(index) * 1.7) * amp * (0.35 + 0.65 * clamp(finite(fade, 1), 0, 1));
}
export const shadowFor = (r, fade = 1) => ({ dy: finite(r) * 2.2, rx: finite(r) * 1.5, ry: finite(r) * 0.5, alpha: 0.12 + 0.18 * clamp(finite(fade, 1), 0, 1) });

// ---- light trails: a point on the quadratic curve a -> c -> b, and where the travelling light is at time tSec.
export function bezierPoint(a, c, b, t) {
  const u = clamp(finite(t), 0, 1), v = 1 - u;
  return { x: v * v * a.x + 2 * v * u * c.x + u * u * b.x, y: v * v * a.y + 2 * v * u * c.y + u * u * b.y };
}
// Phase 0..1 of the light on a link; each link has its own offset (seed) so they do not pulse together.
export function trailPhase(tSec, seed = 0, speed = 0.45) {
  const x = finite(tSec) * speed + (Math.abs(finite(seed)) * 0.6180339887) % 1;
  return x - Math.floor(x);
}
// Points of a short comet: the head at `phase`, then `n - 1` fading followers behind it. [{ t, a, r }] with alpha a and size factor r.
export function trailPoints(phase, n = 5, spacing = 0.035) {
  const out = [];
  for (let k = 0; k < n; k++) out.push({ t: clamp(phase - k * spacing, 0, 1), a: 1 - k / n, r: 1 - k * 0.15 });
  return out;
}

// ---- touch parallax: a touch moves the pointer target by a smaller amount than a mouse.
export const scalePointer = (p, k) => ({ x: finite(p.x) * k, y: finite(p.y) * k });
export const TOUCH_GAIN = 0.6;
