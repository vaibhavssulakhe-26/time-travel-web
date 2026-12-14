// Pure end shaping for open ribbons (Line, Arc, Flow). t runs 0..1 along a ribbon.
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (x) => { const t = clamp01(x); return t * t * (3 - 2 * t); };

export const END_FADE = 0.08; // fade out over the first and last ~8% of the length
export const TAPER = 0.2;     // a branch's free end narrows to a point over its last ~20%

// Opacity multiplier: 0 at both ends, 1 from `frac` in, smooth in between.
export function endFade(t, frac = END_FADE) {
  const x = clamp01(t);
  return smooth(Math.min(x, 1 - x) / frac);
}
// Width multiplier for a free end: 1 until the taper starts, then down to exactly 0 at t = 1.
export function taperScale(t, frac = TAPER) {
  const x = clamp01(t);
  return x <= 1 - frac ? 1 : smooth((1 - x) / frac);
}

export const SIDE_FADE = 0.06; // open layouts: soft fade over 6% of the canvas width at the left and right edges

// Soft side mask. Returns the fade width in px and gradient stops from the canvas edge (pos 0,
// fully erased) to the inside (pos 1, untouched), eased so nothing is cut flat.
export function sideFade(W, frac = SIDE_FADE, steps = 6) {
  const width = Math.max(0, W * frac);
  const stops = [];
  for (let i = 0; i <= steps; i++) { const p = i / steps; stops.push([p, 1 - smooth(p)]); }
  return { width, stops };
}

// Continuous Flow: how far (in u, on each side) the trunk must be drawn past its first and last node so that it
// runs past both canvas edges wherever the view has panned. pxPerUnit = pixels per world unit (focal / dist),
// lineLen = world length of the trunk for u 0..1. The view follows the focus by at most maxPan of the width.
export function bleedU(W, pxPerUnit, lineLen, maxPan = 0.15, slack = 0.1, cap = 2.5) {
  if (!(W > 0) || !(pxPerUnit > 0) || !(lineLen > 0)) return 0.5;
  const need = ((0.5 + maxPan) * W) / (pxPerUnit * 0.8 * lineLen); // 0.8: perspective makes the far parts smaller
  return Math.min(cap, need + slack);
}

// ---- ribbon lighting (pure numbers; the Strip draws with them)
// Weight 0..1 of the travelling light for quad i around a centre quad: 1 at the centre, soft Gaussian falloff.
// The centre is the focused quad (so the light follows the timeline position, forwards and backwards) nudged by the pointer.
export function pulseWeight(i, centre, width = 12) {
  if (!Number.isFinite(i) || !Number.isFinite(centre) || !(width > 0)) return 0;
  const d = (i - centre) / width;
  return Math.exp(-d * d);
}
// Apparent thickness (px) of the ribbon's underside: thinner when far away (f) and when seen edge-on from the back (fr).
export function edgeThickness(f, fr, base = 2.6) {
  const c = (v) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);
  return base * (0.45 + 0.55 * c(f)) * (0.35 + 0.65 * c(fr));
}
