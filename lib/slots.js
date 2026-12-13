// Pure card-slot planning for the Strip: at most 5 cards (focus in the centre, 2 each
// side) in fixed screen slots that can never overlap each other or leave the canvas.
import { clamp, nearestIndex } from "./mobius.js";

export const SLOT_ORDER = [-2, -1, 0, 1, 2];
const REL_W = { 0: 1, 1: 0.78, 2: 0.6 };      // width relative to the centre card
const REL_A = { 0: 1, 1: 0.78, 2: 0.58 };     // opacity (never below the readable minimum)

// Which node sits in which slot. Slot 0 is the focus; negative = older, positive = newer.
// Slots past either end of the list stay empty (nothing is borrowed from the other side).
export function assignSlots(count, pos, span = 2) {
  if (count <= 0) return [];
  const f = nearestIndex(clamp(Number.isFinite(pos) ? pos / Math.max(1, count - 1) : 0, 0, 1), count);
  const out = [];
  for (let s = -span; s <= span; s++) {
    const index = f + s;
    if (index >= 0 && index < count) out.push({ slot: s, index });
  }
  return out;
}

// Five card slots hung on a gentle curve over the lower part of the ribbon (a shallow smile:
// the outer cards sit a little lower and tilt slightly with the curve). Focus card scale 1,
// neighbours 0.75, outer 0.6. Each slot has an unrotated rect (x,y,w,h around cx,cy), its
// tilt, and `bounds`, the box that contains the rotated card; bounds never overlap each other
// and always stay inside the canvas. `ribbon` is the area the ribbon may fill (the whole
// canvas except the strip at the bottom kept for the scroll hint).
export const SLOT_SCALE = { 0: 1, 1: 0.75, 2: 0.6 };
export function planSlots(W, H, { pad = 12, gap = 16, aspect = 2.1, maxCardH = 150, hintH = 64, tilt = 0.02 } = {}) {
  const w = Math.max(1, W), h = Math.max(1, H);
  const hint = Math.min(hintH, 0.12 * h);
  const g = Math.min(gap, Math.max(2, (w - 2 * pad) / 60));
  const rel = (s) => SLOT_SCALE[Math.abs(s)];
  const ang = (s) => s * tilt;
  const k = SLOT_ORDER.map((s) => rel(s) * (Math.abs(Math.cos(ang(s))) + Math.abs(Math.sin(ang(s))) / aspect)); // bounds width per unit cw
  const sumK = k.reduce((a, b) => a + b, 0);
  let ch = Math.min(maxCardH, 0.24 * h);
  let cw = ch * aspect;
  const fitW = (w - 2 * pad - 4 * g) / sumK;
  if (cw > fitW) { cw = Math.max(8, fitW); ch = cw / aspect; }
  const total = cw * sumK + 4 * g;
  let x = (w - total) / 2;
  const amp = 0.2 * ch;                       // how much the outer cards sit lower than the focus card
  const bottomLine = h - pad - hint;
  const cy0 = bottomLine - amp - ch / 2;      // focus card centre
  const slots = [];
  SLOT_ORDER.forEach((s, i) => {
    const sw = cw * rel(s), sh = ch * rel(s), a = ang(s);
    const bw = sw * Math.abs(Math.cos(a)) + sh * Math.abs(Math.sin(a)), bh = sw * Math.abs(Math.sin(a)) + sh * Math.abs(Math.cos(a));
    const cx = x + bw / 2, cy = cy0 + amp * (s / 2) * (s / 2);
    slots.push({ slot: s, cx, cy, x: cx - sw / 2, y: cy - sh / 2, w: sw, h: sh, angle: a, scale: rel(s), alpha: s === 0 ? 1 : Math.abs(s) === 1 ? 0.78 : 0.6, bounds: { x: cx - bw / 2, y: cy - bh / 2, w: bw, h: bh } });
    x += bw + g;
  });
  const rowTop = Math.min(...slots.map((q) => q.bounds.y));
  return { slots, ribbon: { x: 0, y: 0, w, h: Math.max(1, h - hint) }, rowTop, hint };
}

// Greedy word wrap into at most `maxLines` lines of width <= maxW, ellipsis on the last
// line. `measure(str)` returns a pixel width (injected so this stays testable).
export function clampLines(text, maxLines, maxW, measure) {
  const words = String(text || "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [""];
  const lines = [];
  let cur = "";
  for (let w of words) {
    for (;;) {
      const next = cur ? cur + " " + w : w;
      if (measure(next) <= maxW) { cur = next; break; }
      if (cur) { lines.push(cur); cur = ""; continue; }
      let k = 1; // one word wider than the line: split it by characters
      while (k < w.length && measure(w.slice(0, k + 1)) <= maxW) k++;
      lines.push(w.slice(0, k));
      w = w.slice(k);
      if (!w) break;
    }
  }
  if (cur) lines.push(cur);
  const n = Math.max(1, maxLines);
  if (lines.length <= n) return lines;
  const rest = lines.slice(n - 1).join(" ");
  let lo = 0, hi = rest.length; // longest prefix that fits together with the ellipsis
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (measure(rest.slice(0, mid).trimEnd() + "…") <= maxW) lo = mid; else hi = mid - 1; }
  return lines.slice(0, n - 1).concat(rest.slice(0, lo).trimEnd() + "…");
}

// Day-change tick labels. times: node times oldest first. Returns indices where the local
// day differs from the previous node (the first node counts), limited to `max` labels,
// spread evenly. `visible(i)` can exclude off-screen nodes first.
export function dateTickIndices(times, { max = 6, visible = null } = {}) {
  const key = (t) => { const d = new Date(t); return d.getFullYear() * 400 + d.getMonth() * 32 + d.getDate(); };
  const idx = [];
  let prev = null;
  for (let i = 0; i < times.length; i++) {
    const k = key(times[i]);
    if (k !== prev && (!visible || visible(i))) idx.push(i);
    prev = k;
  }
  if (idx.length <= max) return idx;
  const out = [];
  for (let j = 0; j < max; j++) out.push(idx[Math.round((j * (idx.length - 1)) / Math.max(1, max - 1))]);
  return [...new Set(out)];
}

// ---------- the card row as a movable block ----------
// Bottom of a slot including its diamond marker (drawn just under the card).
export function markerBottom(sl) {
  const ds = (sl.slot === 0 ? 8 : 6) * (0.8 + 0.2 * sl.scale);
  return sl.cy + sl.h / 2 + 8 + 12 * sl.scale + ds;
}
// Vertical extent of the whole row (cards plus markers).
export function rowExtent(plan) {
  return { top: Math.min(...plan.slots.map((q) => q.bounds.y)), bottom: Math.max(...plan.slots.map(markerBottom)) };
}
// The same plan moved down by dy (no overlap or width changes; only y).
export function shiftPlan(plan, dy) {
  const slots = plan.slots.map((q) => ({ ...q, cy: q.cy + dy, y: q.y + dy, bounds: { ...q.bounds, y: q.bounds.y + dy } }));
  return { ...plan, slots, rowTop: plan.rowTop + dy };
}
