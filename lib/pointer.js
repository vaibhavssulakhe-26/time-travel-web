// Pointer-driven depth: a damped pointer position (-1..1 on each axis), the small camera tilt and parallax it produces.
// Pure. Used by the Strip (tilt, backdrop parallax) and the custom cursor (smooth ring and trail).
export const MAX_YAW = 0.05;    // radians the ribbon may turn towards the pointer
export const MAX_PITCH = 0.035;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// Pointer position inside a rect as { x, y } in [-1, 1] (0 = centre). Bad input is the centre.
export function normalizePointer(clientX, clientY, rect) {
  if (!rect || !(rect.width > 0) || !(rect.height > 0) || !Number.isFinite(clientX) || !Number.isFinite(clientY)) return { x: 0, y: 0 };
  return { x: clamp(((clientX - rect.left) / rect.width) * 2 - 1, -1, 1), y: clamp(((clientY - rect.top) / rect.height) * 2 - 1, -1, 1) };
}

// Exponential approach to a target, independent of the frame rate. Snaps exactly onto the target when very close,
// so a loop that waits for "arrived" can stop.
export function dampTo(cur, target, dt, rate = 7) {
  if (!Number.isFinite(cur)) return Number.isFinite(target) ? target : 0;
  if (!Number.isFinite(target)) return cur;
  const d = target - cur;
  if (Math.abs(d) < 1e-3) return target;
  const k = 1 - Math.exp(-rate * clamp(Number.isFinite(dt) ? dt : 0, 0, 0.25));
  return cur + d * k;
}

// Camera yaw/pitch offsets (radians) for a pointer position. The ribbon leans towards the pointer.
export const tiltFor = (p, { yaw = MAX_YAW, pitch = MAX_PITCH } = {}) => ({ yaw: clamp(p.x, -1, 1) * yaw, pitch: clamp(p.y, -1, 1) * pitch });

// Layer offset in pixels: nearer layers (larger depth) move more, opposite to the pointer.
export const parallax = (p, depth = 1, px = 12) => ({ x: -clamp(p.x, -1, 1) * depth * px, y: -clamp(p.y, -1, 1) * depth * px * 0.7 });

// Camera dolly: while you travel fast the camera backs off a little (up to 3.5%) so the ribbon "breathes", and it eases back
// when you stop. Returns the target scale multiplier for a travel speed (nodes per second); 1 = no change.
export const MAX_DOLLY = 0.035;
export function dollyFor(speed, { k = 0.0035, max = MAX_DOLLY } = {}) {
  const v = Number.isFinite(speed) ? Math.abs(speed) : 0;
  return 1 - clamp(v * k, 0, max);
}
