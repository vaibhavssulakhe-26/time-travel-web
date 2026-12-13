// Pure geometry for the "Strip" view: a Moebius strip drawn with fake 3D on a
// 2D canvas. No DOM here, so everything can be tested in Node.
export const TAU = Math.PI * 2;
export const STRIP_MAX_NODES = 60;
export const T_MARGIN = 0.18; // keeps the oldest/newest node off the twist seam

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

// Centreline: a figure-eight (lemniscate) loop, lifted in z so the two arms
// cross one above the other instead of through each other. Closes at t = 2*pi.
export const SCALE_X = 1.4;
export const LIFT = 0.5;
export function centerline(t, R = 1) {
  const k = R * SCALE_X;
  return { x: k * Math.cos(t), y: k * Math.sin(t) * Math.cos(t), z: R * LIFT * Math.sin(t) };
}

// Direction across the ribbon at t (unit length): the in-plane normal of the
// loop, turned towards z by half the loop angle. After one loop (t + 2*pi)
// the direction is exactly reversed: a half twist, i.e. a Moebius ribbon.
export function ribbonDir(t) {
  const tx = -SCALE_X * Math.sin(t), ty = SCALE_X * Math.cos(2 * t);
  const len = Math.hypot(tx, ty) || 1;
  const nx = -ty / len, ny = tx / len;
  const c = Math.cos(t / 2), sn = Math.sin(t / 2);
  return { x: c * nx, y: c * ny, z: sn };
}

// Point on the ribbon: s is the signed offset across the ribbon (-w..w).
export function mobiusPoint(t, s, R = 1) {
  const c = centerline(t, R), d = ribbonDir(t);
  return { x: c.x + s * d.x, y: c.y + s * d.y, z: c.z + s * d.z };
}

// Travel position u is a number in [0, 1]; NaN/undefined fall back to 0.
export const clampTravel = (u) => (Number.isFinite(u) ? clamp(u, 0, 1) : 0);

// Strip parameter t for a travel position (older -> newer = small -> large t).
export const tOfTravel = (u) => T_MARGIN + clampTravel(u) * (TAU - 2 * T_MARGIN);

// Travel position of node `index` among `count` nodes (oldest first).
export const travelOfIndex = (index, count) => (count <= 1 ? 0.5 : clampTravel(index / (count - 1)));
export const nodeT = (index, count) => tOfTravel(travelOfIndex(index, count));
export const nearestIndex = (u, count) => (count <= 0 ? -1 : clamp(Math.round(clampTravel(u) * (count - 1)), 0, count - 1));

// Move by whole node steps, clamped.
export function stepTravel(u, steps, count) {
  if (count <= 1) return clampTravel(u);
  return clampTravel(u + steps / (count - 1));
}

// Camera: orbit the scene by `yaw` about its up axis (z), tilt by `pitch`.
// After rotation +z points at the viewer and +y is up. The focus point is
// panned towards the screen centre (pan = 1: exactly the centre).
export function makeCamera({ focusT, focusPoint = null, yaw = 0, pitch = -0.8, R = 1, dist = 4.2, focal = 300, width = 800, height = 500, pan = 1 }) {
  const cz = Math.cos(yaw), sz = Math.sin(yaw), cx = Math.cos(pitch), sx = Math.sin(pitch);
  const rotate = (p) => {
    const x1 = p.x * cz - p.y * sz, y1 = p.x * sz + p.y * cz;
    return { x: x1, y: y1 * cx - p.z * sx, z: y1 * sx + p.z * cx };
  };
  const raw = (p) => {
    const r = rotate(p);
    const d = Math.max(0.3, dist - r.z);
    const scale = focal / d;
    return { x: r.x * scale, y: -r.y * scale, z: r.z, scale, rx: r.x, ry: r.y };
  };
  const f = raw(focusPoint || mobiusPoint(focusT, 0, R));
  const ox = width / 2 - f.x * pan, oy = height / 2 - f.y * pan; // pan 0: scene origin at centre
  return {
    focusScale: f.scale,
    project(p) {
      const q = raw(p);
      return { x: q.x + ox, y: q.y + oy, z: q.z, scale: q.scale, rx: q.rx, ry: q.ry };
    },
  };
}

// Opacity by depth: far side ~0.25, near side 1.
export function depthFade(z, R = 1, w = 0.35) {
  const span = R + w;
  return clamp(0.25 + 0.75 * ((z + span) / (2 * span)), 0.25, 1);
}

// `segments` quads along the ribbon, consistently wound (a0 -> a1 along t, then
// across to b). pts = a0,a1,b1,b0 (a = s -w edge, b = s +w edge).
// depth = mean z of the four corners (the quad centre; bigger = nearer).
// area: signed screen area (y down); a quad is `front` (its normal faces the
// viewer) when the area is negative, so the sign flips only where it is edge-on.
// `point(u, s)` maps u in 0..1 (along the ribbon) and s (offset across) to 3D; the default is the
// figure-eight loop. `closed` ribbons get the seam fade in softFacing.
export function buildQuads(segments, R, w, cam, point = (u, s) => mobiusPoint(u * TAU, s, R), closed = true) {
  const quads = [];
  for (let i = 0; i < segments; i++) {
    const u0 = i / segments, u1 = (i + 1) / segments, t0 = u0 * TAU, t1 = u1 * TAU;
    const pts = [point(u0, -w), point(u1, -w), point(u1, w), point(u0, w)].map((p) => cam.project(p));
    let area = 0;
    for (let k = 0; k < 4; k++) { const p = pts[k], q = pts[(k + 1) % 4]; area += p.x * q.y - q.x * p.y; }
    quads.push({ i, t: (t0 + t1) / 2, pts, depth: pts.reduce((a, p) => a + p.z, 0) / 4, front: area < 0, area: area / 2 });
  }
  softFacing(quads, 28, closed);
  return quads;
}

// A Moebius ribbon is one-sided, so "front/back" cannot be consistent all the
// way round: it must jump somewhere (at the seam). Give every quad a smooth
// `facing` weight in 0..1 (1 = clearly facing the viewer, 0 = clearly away).
// It passes smoothly through 0.5 where the ribbon is edge-on, and is eased to
// 0.5 near the seam so the jump there is invisible.
export function softFacing(quads, fade = 28, closed = true) {
  const n = quads.length;
  let maxA = 1e-9;
  for (const q of quads) maxA = Math.max(maxA, Math.abs(q.area));
  quads.forEach((q, i) => {
    const edgeOn = 0.5 + 0.5 * Math.tanh(-q.area / (0.3 * maxA));
    const d = Math.min(i + 0.5, n - i - 0.5) / fade; // distance to the seam, in fade lengths
    const k = !closed || d >= 1 ? 1 : d * d * (3 - 2 * d);
    q.facing = 0.5 + (edgeOn - 0.5) * k;
  });
  return quads;
}

// Deterministic pseudo-random numbers (so sparkles/stars never jump around).
export function rng(seed) {
  let a = seed >>> 0 || 1;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
// Faint sparkles on the ribbon surface: parameter t, offset fraction (-1..1), size, brightness.
export function sparkles(count = 36, seed = 7) {
  const r = rng(seed);
  return Array.from({ length: count }, () => ({ t: r() * TAU, u: r() * 1.7 - 0.85, size: 0.6 + r() * 1.2, a: 0.35 + r() * 0.5 }));
}
// Background stars in unit coordinates.
export function stars(count = 180, seed = 11) {
  const r = rng(seed);
  return Array.from({ length: count }, () => ({ x: r(), y: r(), r: 0.35 + r() * r() * 1.5, a: 0.25 + r() * 0.65, tint: r() }));
}

// Back-to-front (painter's order): smallest depth first; ties keep input order.
export function sortBackToFront(items) {
  return items.map((it, k) => [it, k]).sort((a, b) => a[0].depth - b[0].depth || a[1] - b[1]).map((x) => x[0]);
}

// Newest `max` nodes, oldest first (same ordering rule as the tree).
export function stripNodes(nodes, max = STRIP_MAX_NODES) {
  const sorted = [...nodes].sort((a, b) => a.time - b.time || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return sorted.length > max ? sorted.slice(sorted.length - max) : sorted;
}

// ---------- cards vs dots ----------
export const CARD_COUNT = 12;
export const CARD_SPACING = 0.3; // radians between neighbouring card slots along the ribbon

// Indices of the `k` nodes nearest to the (fractional) focus position `pos`,
// ascending. Ties go to the lower index. If there are <= k nodes, all of them.
export function pickCards(count, pos, k = CARD_COUNT) {
  if (count <= 0) return [];
  if (count <= k) return Array.from({ length: count }, (_, i) => i);
  const p = Number.isFinite(pos) ? clamp(pos, 0, count - 1) : 0;
  const idx = Array.from({ length: count }, (_, i) => i);
  idx.sort((a, b) => Math.abs(a - p) - Math.abs(b - p) || a - b);
  return idx.slice(0, k).sort((a, b) => a - b);
}
// "card" for the nearest k nodes, "dot" for everything else.
export function classifyNodes(count, pos, k = CARD_COUNT) {
  const out = Array(Math.max(0, count)).fill("dot");
  for (const i of pickCards(count, pos, k)) out[i] = "card";
  return out;
}
// Cards alternate between the two sides of the ribbon by node index, so a card
// keeps its side while you travel. -1 / +1.
export const cardSide = (i) => (i % 2 === 0 ? -1 : 1);
// Fade for cards at the edge of the window (1 inside, 0 outside) so they never pop.
export function cardWeight(delta, k = CARD_COUNT) {
  return clamp(k / 2 + 0.7 - Math.abs(delta), 0, 1);
}
// Where along the ribbon card i is hung: the focus card sits exactly at the focus,
// its neighbours are spread `spacing` radians apart (wider than the nodes themselves).
export function cardSlotT(i, pos, count, spacing = CARD_SPACING) {
  const tFocus = count <= 1 ? tOfTravel(0.5) : tOfTravel(clamp(pos, 0, count - 1) / (count - 1));
  return tFocus + (i - pos) * spacing;
}
// Screen-space offset (px) perpendicular to the ribbon direction (tx,ty), to one side.
export function sideOffset(tx, ty, side, dist) {
  const len = Math.hypot(tx, ty);
  if (!len) return { x: 0, y: side * dist };
  return { x: (-ty / len) * side * dist, y: (tx / len) * side * dist };
}

// ---------- ambient particles ----------
export function makeParticles(count = 80, seed = 23) {
  const r = rng(seed);
  return Array.from({ length: count }, () => ({ t: r() * TAU, u: r() * 1.8 - 0.9, v: 0.05 + r() * 0.12, size: 0.7 + r() * 1.1, a: 0.3 + r() * 0.6 }));
}
// Advance by dt seconds (pure: returns new particles). dt is capped so a long
// pause (hidden tab) does not make them jump.
export function stepParticles(ps, dt) {
  const d = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.25);
  return ps.map((p) => { const t = p.t + p.v * d; return { ...p, t: t >= 0 && t < TAU ? t : ((t % TAU) + TAU) % TAU }; });
}

// ---------- slow-frame guard ----------
// push(ms) returns true once `frames` consecutive frames were slower than `limitMs`.
export function makeSlowDetector(limitMs = 30, frames = 30) {
  let run = 0;
  return {
    push(ms) { run = ms > limitMs ? run + 1 : 0; return run >= frames; },
    reset() { run = 0; },
    run: () => run,
  };
}
