// Pure motion maths for the Strip: phase (a continuous node position), inertia, snap,
// the long-distance jump, the first-look intro and easing back of tilt. No DOM, no drawing.
import { clamp } from "./mobius.js";

export const SNAP_SPEED = 0.35;  // nodes per second: below this the strip eases into the nearest node
export const DECAY_TAU = 0.32;   // seconds: how quickly scroll velocity fades
export const SNAP_TAU = 0.11;    // seconds: how quickly it eases into the snap target
export const VEL_GAIN = 7;       // nodes/s of velocity per node of wheel travel
export const MAX_VEL = 30;

export const easeInOutCubic = (t) => { const x = clamp(t, 0, 1); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
export const easeOutCubic = (t) => 1 - Math.pow(1 - clamp(t, 0, 1), 3);

// ---------- phase + inertia ----------
// m = { pos, vel, snap }: pos = node position (float, 0..n-1), vel = nodes/s,
// snap = node index being eased into (or null).
export const makeMotion = (pos = 0) => ({ pos, vel: 0, snap: null });

export function addVelocity(m, nodes) {
  return { pos: m.pos, vel: clamp(m.vel + nodes * VEL_GAIN, -MAX_VEL, MAX_VEL), snap: null };
}
export const setVelocity = (m, vel) => ({ pos: m.pos, vel: clamp(Number.isFinite(vel) ? vel : 0, -MAX_VEL, MAX_VEL), snap: null });
export const easeTo = (m, index) => ({ pos: m.pos, vel: 0, snap: index });
// Reduced motion: no inertia, move whole nodes at once.
export function stepNodes(m, delta, n) {
  const base = m.snap !== null ? m.snap : Math.round(m.pos);
  const to = clamp(base + delta, 0, Math.max(0, n - 1));
  return { pos: to, vel: 0, snap: null };
}
export function isMotionIdle(m) {
  return m.snap === null && m.vel === 0 && Math.abs(m.pos - Math.round(m.pos)) < 1e-9;
}

export function stepMotion(m, dtIn, n, reduced = false) {
  const dt = clamp(Number.isFinite(dtIn) ? dtIn : 0, 0, 0.1);
  if (n <= 1) return makeMotion(0);
  const max = n - 1;
  let { pos, vel, snap } = m;
  if (reduced) return { pos: snap !== null ? snap : clamp(Math.round(pos), 0, max), vel: 0, snap: null };
  if (snap === null && Math.abs(vel) >= SNAP_SPEED) {
    pos += vel * dt;
    vel *= Math.exp(-dt / DECAY_TAU);
    if (pos <= 0 || pos >= max) { pos = clamp(pos, 0, max); vel = 0; } // hit an end of the strip
  }
  if (snap === null && Math.abs(vel) < SNAP_SPEED) { vel = 0; snap = clamp(Math.round(pos), 0, max); }
  if (snap !== null) {
    pos += (snap - pos) * (1 - Math.exp(-dt / SNAP_TAU));
    if (Math.abs(snap - pos) < 0.002) { pos = snap; snap = null; }
  }
  return { pos, vel, snap };
}

// Eases a view offset (tilt, yaw) back to zero.
export function relax(v, dtIn, tau = 0.35) {
  if (!Number.isFinite(v)) return 0;
  const dt = clamp(Number.isFinite(dtIn) ? dtIn : 0, 0, 0.1);
  const out = v * Math.exp(-dt / tau);
  return Math.abs(out) < 1e-3 ? 0 : out;
}

// ---------- jump (far target) ----------
export const JUMP_MIN_NODES = 6;
export const JUMP_MS = 600;
export const JUMP_MARKER_END = 0.7; // marker rides the arc in the first 70%, then the ribbon settles
export const shouldJump = (from, to, reduced = false) => !reduced && Math.abs(to - from) >= JUMP_MIN_NODES;
export const jumpPlan = (from, to, startMs) => ({ from, to, start: startMs, dur: JUMP_MS });
export function jumpAt(plan, nowMs) {
  const t = clamp((nowMs - plan.start) / plan.dur, 0, 1);
  const marker = easeInOutCubic(clamp(t / JUMP_MARKER_END, 0, 1));
  const settle = t <= JUMP_MARKER_END ? 0 : easeOutCubic((t - JUMP_MARKER_END) / (1 - JUMP_MARKER_END));
  return {
    t, marker, settle, done: t >= 1,
    pos: plan.from + (plan.to - plan.from) * settle,                       // the ribbon itself moves in the settle part
    counter: Math.round(plan.from + (plan.to - plan.from) * marker),        // date counter ticks while the marker rides
    streak: t < 1 ? Math.sin(Math.PI * clamp(t / JUMP_MARKER_END, 0, 1)) : 0,
  };
}
// Curved path between two screen points: a quadratic curve bowed to one side.
export function arcControl(a, b, bow = 0.28, maxBow = 160) {
  const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
  const lift = Math.min(maxBow, len * bow);
  let nx = -dy / len, ny = dx / len;
  if (ny > 0) { nx = -nx; ny = -ny; } // always bow upwards on screen
  return { x: (a.x + b.x) / 2 + nx * lift, y: (a.y + b.y) / 2 + ny * lift };
}
export function arcPoint(a, c, b, t) {
  const u = 1 - t;
  return { x: u * u * a.x + 2 * u * t * c.x + t * t * b.x, y: u * u * a.y + 2 * u * t * c.y + t * t * b.y };
}

// ---------- first-look intro ----------
export const INTRO_MS = 2500;
export const INTRO_MIN_NODES = 3;
export function introPlan(count, { reduced = false, played = false, startMs = 0 } = {}) {
  if (reduced || played || count < INTRO_MIN_NODES) return null;
  return { from: 0, to: count - 1, start: startMs, dur: INTRO_MS };
}
export function introAt(plan, nowMs) {
  const t = clamp((nowMs - plan.start) / plan.dur, 0, 1);
  return { t, pos: plan.from + (plan.to - plan.from) * easeInOutCubic(t), done: t >= 1 };
}
