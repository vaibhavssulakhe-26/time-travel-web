// Tree bubble map: every session is a circle. Pure: no DOM, no randomness (same input, same output).
//  - radius grows with sqrt(pages) but is clamped: a huge session is never drawn more than 4x the smallest circle;
//  - circles are packed along a spiral, biggest first, so they never overlap;
//  - colours come from a stable hash of the main domain (a fixed dark-theme palette, text contrast >= 4.5:1);
//  - labels sit inside a circle when they fit, else below it, else are left out (the full text is in the hover title).
//  - opening a bubble shows its pages as a left-to-right tree of cards (layoutOpen).
import { groupSessions, SESSION_GAP_MS } from "./treesessions.js";
import { layoutSession, CARD_W, CARD_H, GAP_X, GAP_Y } from "./treelayout.js";
import { parentConfidenceOf } from "./parent.js";

export const MIN_R = 70, R_K = 12, MAX_R_FACTOR = 4, GAP = 14, PAD = 40;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function bubbleRadius(count, { minR = MIN_R, k = R_K, maxR = minR * MAX_R_FACTOR } = {}) {
  const c = Number.isFinite(count) && count > 0 ? count : 1;
  return clamp(minR + k * Math.sqrt(c), minR, Math.min(maxR, minR * MAX_R_FACTOR));
}

// ---- packing. circles: [{ id, r }] in priority order (earlier = more important on ties). Returns Map id -> { x, y }.
// Biggest circles first, each at the first free place along one outward spiral. A grid keeps the overlap test local.
export function packCircles(circles, { gap = GAP } = {}) {
  const order = circles.map((c, i) => ({ ...c, i })).sort((a, b) => b.r - a.r || a.i - b.i);
  const out = new Map();
  if (!order.length) return out;
  const maxR = order[0].r;
  const meanR = order.reduce((s, c) => s + c.r, 0) / order.length;
  const pitch = 2 * meanR + gap;                    // distance between turns of the spiral
  const cell = 2 * maxR + gap;
  const grid = new Map();
  const key = (cx, cy) => cx * 73856093 ^ cy * 19349663;
  const cellOf = (v) => Math.floor(v / cell);
  const placed = [];
  const free = (x, y, r) => {
    const gx = cellOf(x), gy = cellOf(y);
    for (let a = gx - 1; a <= gx + 1; a++) for (let b = gy - 1; b <= gy + 1; b++) {
      const list = grid.get(key(a, b));
      if (!list) continue;
      for (const p of list) { const dx = p.x - x, dy = p.y - y, rr = p.r + r + gap; if (dx * dx + dy * dy < rr * rr - 1e-6) return false; }
    }
    return true;
  };
  const add = (c, x, y) => { const p = { id: c.id, x, y, r: c.r }; placed.push(p); const k = key(cellOf(x), cellOf(y)); (grid.get(k) || grid.set(k, []).get(k)).push(p); out.set(c.id, { x, y }); };
  let t = 0, prevR = order[0].r;
  add(order[0], 0, 0);
  for (let n = 1; n < order.length; n++) {
    const c = order[n];
    const rhoAt = (tt) => (pitch * tt) / (2 * Math.PI);
    // back up a little along the spiral so a smaller circle can use the room left behind, then walk outwards
    let rho = rhoAt(t);
    t = Math.max(0, t - (2 * (c.r + prevR + gap)) / Math.max(rho, 2 * (c.r + gap)));
    const ds = Math.max(4, c.r * 0.2);
    for (let guard = 0; guard < 5e6; guard++) {
      rho = rhoAt(t);
      const x = rho * Math.cos(t), y = rho * Math.sin(t);
      if (free(x, y, c.r)) { add(c, x, y); prevR = c.r; break; }
      t += ds / Math.max(rho, ds);
    }
  }
  return out;
}

// ---- colour: a fixed palette, chosen by a stable hash of the domain
export const PALETTE = [18, 38, 52, 150, 178, 200, 230, 262, 290, 330]; // hues (degrees): amber to violet to rose
export const BG = "#1a0f0a", INK = "#f4e8da";
export function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
export const hueFor = (domain) => PALETTE[hashStr(String(domain || "")) % PALETTE.length];
export function hslToRgb(h, s, l) {
  s /= 100; l /= 100;
  const k = (n) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [Math.round(255 * f(0)), Math.round(255 * f(8)), Math.round(255 * f(4))];
}
const hex = (rgb) => "#" + rgb.map((v) => v.toString(16).padStart(2, "0")).join("");
const rgbOf = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
export const FILL_ALPHA = 0.2;
export function bubbleColors(domain) {
  const h = hueFor(domain);
  const base = hslToRgb(h, 58, 52), bg = rgbOf(BG);
  const composite = hex(base.map((v, i) => Math.round(v * FILL_ALPHA + bg[i] * (1 - FILL_ALPHA)))); // what the eye sees: the fill over the dark card colour
  return { hue: h, fill: `hsl(${h} 58% 52% / ${FILL_ALPHA})`, outline: `hsl(${h} 70% 62%)`, composite, text: INK };
}
const lum = (h) => { const [r, g, b] = rgbOf(h).map((v) => v / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

// ---- layout of the whole map
const fmtDate = (t) => new Date(t).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" });
export function layoutBubbles(nodes, { gapMs = SESSION_GAP_MS } = {}) {
  const sessions = groupSessions(nodes, gapMs);   // newest first
  const circles = sessions.map((s) => ({ id: s.id, r: bubbleRadius(s.count) }));
  const pos = packCircles(circles);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const c of circles) { const p = pos.get(c.id); minX = Math.min(minX, p.x - c.r); minY = Math.min(minY, p.y - c.r); maxX = Math.max(maxX, p.x + c.r); maxY = Math.max(maxY, p.y + c.r); }
  const out = [], byNode = new Map();
  sessions.forEach((s, i) => {
    const p = pos.get(s.id), r = circles[i].r;
    const colors = bubbleColors(s.topDomain);
    const c = { id: s.id, cx: p.x - minX + PAD, cy: p.y - minY + PAD, r, count: s.count, start: s.start, end: s.end, topDomain: s.topDomain, date: fmtDate(s.end), colors, nodes: s.nodes };
    out.push(c);
    for (const n of s.nodes) byNode.set(n.id, s.id);
  });
  return { circles: out, byNode, width: out.length ? maxX - minX + 2 * PAD : 0, height: out.length ? maxY - minY + 2 * PAD : 0 };
}

// ---- labels (screen coordinates)
export const LABEL = { font: 12, lineH: 15, charW: 7, belowChars: 22, minInsideChars: 6 };
export function shorten(text, max) {
  const s = String(text == null ? "" : text);
  if (max <= 0) return "";
  if (s.length <= max) return s;
  return max <= 1 ? "…" : s.slice(0, max - 1).trimEnd() + "…";
}
export const labelLines = (c) => [c.date, c.topDomain, `${c.count} page${c.count === 1 ? "" : "s"}`];
const rectHitsCircle = (r, c) => { const nx = clamp(c.x, r.x, r.x + r.w), ny = clamp(c.y, r.y, r.y + r.h); return (nx - c.x) ** 2 + (ny - c.y) ** 2 < c.r * c.r; };
const rectsHit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

// circles: [{ id, x, y, rs, lines: [..] }] (screen centre and radius in px). Returns Map id -> { mode, lines, rect }.
// mode "inside": the lines fit in the circle. "below": a box under the circle that touches no other label and no other circle.
// "none": no room; the circle keeps its hover title and its accessible name. Deterministic: biggest circles are placed first.
export function placeLabels(circles, viewport = null) {
  const res = new Map();
  const boxes = [];
  const order = circles.map((c, i) => ({ c, i })).sort((a, b) => b.c.rs - a.c.rs || a.i - b.i).slice(0, 400); // the rest stay unlabelled
  const { lineH, charW, belowChars, minInsideChars } = LABEL;
  for (const { c } of order) {
    const lines = c.lines;
    const blockH = lines.length * lineH;
    const chord = c.rs > blockH / 2 ? 2 * Math.sqrt(c.rs * c.rs - (blockH / 2) ** 2) * 0.92 : 0;
    const chars = Math.floor(chord / charW);
    if (chars >= minInsideChars) {
      const l = lines.map((t) => shorten(t, chars));
      res.set(c.id, { mode: "inside", lines: l, rect: { x: c.x - c.rs, y: c.y - c.rs, w: 2 * c.rs, h: 2 * c.rs } });
      continue;
    }
    if (c.rs < 5) { res.set(c.id, { mode: "none", lines, rect: null }); continue; }
    const l = lines.map((t) => shorten(t, belowChars));
    const w = Math.max(...l.map((t) => t.length)) * charW + 6, h = blockH + 2;
    const rect = { x: c.x - w / 2, y: c.y + c.rs + 3, w, h };
    const inView = !viewport || (rect.x >= 0 && rect.y >= 0 && rect.x + rect.w <= viewport.w && rect.y + rect.h <= viewport.h);
    const clash = !inView || boxes.some((b) => rectsHit(rect, b)) || circles.some((o) => o !== c && rectHitsCircle(rect, { x: o.x, y: o.y, r: o.rs })) || rectHitsCircle(rect, { x: c.x, y: c.y, r: c.rs });
    if (clash) { res.set(c.id, { mode: "none", lines: l, rect: null }); continue; }
    boxes.push(rect);
    res.set(c.id, { mode: "below", lines: l, rect });
  }
  for (const c of circles) if (!res.has(c.id)) res.set(c.id, { mode: "none", lines: c.lines, rect: null });
  return res;
}

// ---- culling and "zoom in on a bubble"
export const circleRect = (c) => ({ x: c.cx - c.r, y: c.cy - c.r, w: 2 * c.r, h: 2 * c.r });
export const visibleCircles = (circles, view, margin = 0) => circles.filter((c) => c.cx + c.r > view.x - margin && c.cx - c.r < view.x + view.w + margin && c.cy + c.r > view.y - margin && c.cy - c.r < view.y + view.h + margin);
export const OPEN_FRACTION = 0.35;
// The bubble under the middle of the view opens when it is shown at least `frac` of the view's smaller side wide.
export function bubbleToOpen(circles, view, scale, vw, vh, frac = OPEN_FRACTION) {
  const cx = view.x + view.w / 2, cy = view.y + view.h / 2;
  let best = null, bd = Infinity;
  for (const c of circles) { const d = Math.hypot(c.cx - cx, c.cy - cy); if (d <= c.r && d < bd) { best = c; bd = d; } }
  return best && 2 * best.r * scale >= frac * Math.min(vw, vh) ? best : null;
}

// ---- an opened bubble: its pages as a left-to-right tree of cards (depth = x, siblings stacked); no branches = a wrapped chain
export function layoutOpen(circle) {
  const l = layoutSession({ nodes: circle.nodes });
  const items = l.items.map((it) => ({ node: it.node, col: it.col, row: it.row, depth: it.depth, x: PAD + it.col * (CARD_W + GAP_X), y: PAD + it.row * (CARD_H + GAP_Y) }));
  const edges = l.edges.map((e) => ({ ...e }));
  return { items, edges, cardW: CARD_W, cardH: CARD_H, width: 2 * PAD + l.cols * (CARD_W + GAP_X) - GAP_X, height: 2 * PAD + l.rows * (CARD_H + GAP_Y) - GAP_Y };
}
export const visibleItems = (items, view, margin = 0, w = CARD_W, h = CARD_H) => items.filter((i) => i.x + w > view.x - margin && i.x < view.x + view.w + margin && i.y + h > view.y - margin && i.y < view.y + view.h + margin);
