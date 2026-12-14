// Search-to-node animation maths. Pure: no DOM, no timers. A flight goes from a start value to an exact target in 0.8 to 1.4
// seconds with ease-in-out. Under reduced motion (or Effects OFF) the duration is 0: the first frame is already the target.
export const MIN_MS = 800, MAX_MS = 1400;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const fin = (v, d = 0) => (Number.isFinite(v) ? v : d);

export const easeInOut = (t) => { const x = clamp(fin(t), 0, 1); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
export const lerp = (a, b, t) => a + (b - a) * t;

// Duration in ms: 0 when motion is off, else grows slowly with the distance (any unit) and stays inside 800..1400 ms.
export function flightDuration(distance, { reduced = false, effects = true, scale = 1 } = {}) {
  if (reduced || !effects) return 0;
  const d = Math.abs(fin(distance)) / (scale > 0 ? scale : 1);
  return Math.round(clamp(MIN_MS + 140 * Math.log1p(d), MIN_MS, MAX_MS));
}

// A flight: { from, to, ms, startMs }. flightAt gives { t: eased progress 0..1, v: value, done }.
export const makeFlight = ({ from, to, ms, startMs }) => ({ from: fin(from), to: fin(to), ms: Math.max(0, fin(ms)), startMs: fin(startMs) });
export function flightAt(f, nowMs) {
  if (!(f.ms > 0)) return { t: 1, v: f.to, done: true };
  const p = clamp((fin(nowMs) - f.startMs) / f.ms, 0, 1);
  if (p >= 1) return { t: 1, v: f.to, done: true };          // the end is exactly the target
  if (p <= 0) return { t: 0, v: f.from, done: false };       // the first frame is exactly the start
  const t = easeInOut(p);
  return { t, v: lerp(f.from, f.to, t), done: false };
}

// A view flight (Tree): scale and centre travel together; the scale dips in the middle ("zoom out, pan, zoom in").
// from/to: { scale, cx, cy } (cx, cy = the world point at the middle of the screen). e = eased progress 0..1.
export function dipFor(distance, viewSize) { return clamp(0.18 * Math.log1p(Math.abs(fin(distance)) / Math.max(1, fin(viewSize, 1))), 0, 0.9); }
export function viewAt(from, to, e, dip = 0) {
  const t = clamp(fin(e), 0, 1);
  if (t >= 1) return { scale: to.scale, cx: to.cx, cy: to.cy };
  if (t <= 0) return { scale: from.scale, cx: from.cx, cy: from.cy };
  const ls = lerp(Math.log(Math.max(1e-6, from.scale)), Math.log(Math.max(1e-6, to.scale)), t) - dip * Math.sin(Math.PI * t);
  return { scale: Math.exp(ls), cx: lerp(from.cx, to.cx, t), cy: lerp(from.cy, to.cy, t) };
}

// Runs one flight at a time. start() cancels the one in progress cleanly (its onCancel runs, its onDone never does).
export function createFlyer() {
  let cur = null;
  return {
    start({ from, to, ms, onFrame, onDone, onCancel }, nowMs) {
      if (cur) { const c = cur; cur = null; if (c.onCancel) c.onCancel(); }
      cur = { f: makeFlight({ from, to, ms, startMs: nowMs }), onFrame, onDone, onCancel };
      return this.tick(nowMs);
    },
    tick(nowMs) {
      if (!cur) return false;
      const c = cur, s = flightAt(c.f, nowMs);
      if (c.onFrame) c.onFrame(s.v, s.t);
      if (s.done) { cur = null; if (c.onDone) c.onDone(); }
      return cur !== null;
    },
    cancel() { if (!cur) return; const c = cur; cur = null; if (c.onCancel) c.onCancel(); },
    active: () => cur !== null,
  };
}

// The pulse highlight after a flight: 0..1 phase and a fading strength for `ms` after `startMs`.
export const PULSE_MS = 1800;
export function pulseAt(startMs, nowMs, ms = PULSE_MS) {
  if (!Number.isFinite(startMs) || !Number.isFinite(nowMs)) return { on: false, phase: 0, strength: 0 };
  const p = (nowMs - startMs) / ms;
  if (p < 0 || p >= 1) return { on: false, phase: 0, strength: 0 };
  return { on: true, phase: (p * 3) % 1, strength: 1 - p };
}
