// Tree cluster layout. Pure: no DOM. Sessions (lib/treesessions.js) become clusters; a cluster is a left-to-right tree
// (depth = x, siblings stacked, roots at the left) or, when it has no branches, a horizontal chain wrapped every MAX_ROW cards.
// Clusters are packed into a wrapping masonry grid, newest first. Nothing overlaps and every card stays inside its cluster.
import { groupSessions, SESSION_GAP_MS } from "./treesessions.js";
import { parentConfidenceOf } from "./parent.js";

export const CARD_W = 190, CARD_H = 140, GAP_X = 60, GAP_Y = 30;
export const PAD = 16, HEAD = 36, CLUSTER_GAP = 44;
export const MAX_ROW = 8;       // a chain wraps to a new row after this many cards
export const MAX_COLS = 10;     // a deep tree wraps its depth into bands after this many columns
export const MIN_COLS = 2;      // a cluster is at least two cards wide so a bubble can carry a readable label
export const SEMANTIC_ZOOM = 0.55; // below this scale clusters are drawn as labelled bubbles, not cards

export const treeMode = (scale) => (scale < SEMANTIC_ZOOM ? "bubbles" : "cards");

const byTime = (a, b) => a.time - b.time || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

// Positions inside one session, relative to the cluster's content origin. Returns { cols, rows, items, edges }.
export function layoutSession(session) {
  const nodes = [...session.nodes].sort(byTime);
  const inSet = new Set(nodes.map((n) => n.id));
  const kids = new Map();
  const roots = [];
  for (const n of nodes) {
    if (n.parentId && n.parentId !== n.id && inSet.has(n.parentId)) { if (!kids.has(n.parentId)) kids.set(n.parentId, []); kids.get(n.parentId).push(n); }
    else roots.push(n);
  }
  const edges = [];
  for (const n of nodes) if (n.parentId && n.parentId !== n.id && inSet.has(n.parentId)) edges.push({ from: n.parentId, to: n.id, confirmed: parentConfidenceOf(n) === "confirmed" });
  const branching = [...kids.values()].some((k) => k.length > 1);
  const items = [];

  if (!branching) { // chain: time order, wrapped
    nodes.forEach((n, i) => items.push({ node: n, col: i % MAX_ROW, row: Math.floor(i / MAX_ROW) }));
    const cols = Math.min(MAX_ROW, nodes.length), rows = Math.ceil(nodes.length / MAX_ROW);
    return { cols: Math.max(1, cols), rows: Math.max(1, rows), items, edges };
  }
  // tree: leaves take their own row, a parent shares the row of its first child
  const seen = new Set();
  const place = new Map();
  let nextRow = 0, maxDepth = 0;
  const walk = (n, depth) => {
    seen.add(n.id);
    maxDepth = Math.max(maxDepth, depth);
    const ch = (kids.get(n.id) || []).filter((k) => !seen.has(k.id));
    let row = null;
    if (!ch.length) row = nextRow++;
    else for (const k of ch) { const r = walk(k, depth + 1); if (row === null) row = r; }
    place.set(n.id, { depth, row });
    return row;
  };
  for (const r of roots) if (!seen.has(r.id)) walk(r, 0);
  for (const n of nodes) if (!seen.has(n.id)) walk(n, 0); // links that form a loop
  const totalRows = Math.max(1, nextRow);
  for (const n of nodes) {
    const p = place.get(n.id);
    items.push({ node: n, col: p.depth % MAX_COLS, row: p.row + Math.floor(p.depth / MAX_COLS) * totalRows, depth: p.depth });
  }
  const bands = Math.floor(maxDepth / MAX_COLS) + 1;
  return { cols: Math.min(MAX_COLS, maxDepth + 1), rows: totalRows * bands, items, edges };
}

// Skyline packing: each box goes to the lowest free place (leftmost on ties) inside a width W. Returns [{ x, y }].
export function packBoxes(boxes, W, gap = CLUSTER_GAP) {
  let sky = [{ x: 0, w: W, y: 0 }];
  const out = [];
  const heightOver = (x, w) => { let y = 0; for (const s of sky) if (s.x < x + w && s.x + s.w > x) y = Math.max(y, s.y); return y; };
  for (const b of boxes) {
    const bw = Math.min(b.w + gap, W), bh = b.h + gap;
    let best = null;
    for (const s of sky) {
      if (s.x + bw > W + 1e-6) continue;
      const y = heightOver(s.x, bw);
      if (!best || y < best.y - 1e-6 || (Math.abs(y - best.y) <= 1e-6 && s.x < best.x)) best = { x: s.x, y };
    }
    if (!best) best = { x: 0, y: Math.max(0, ...sky.map((s) => s.y)) };
    out.push({ x: best.x, y: best.y });
    const nx = best.x, nr = best.x + bw, ny = best.y + bh, next = [];
    for (const s of sky) {
      const sr = s.x + s.w;
      if (sr <= nx || s.x >= nr) { next.push(s); continue; }
      if (s.x < nx) next.push({ x: s.x, w: nx - s.x, y: s.y });
      if (sr > nr) next.push({ x: nr, w: sr - nr, y: s.y });
    }
    next.push({ x: nx, w: nr - nx, y: ny });
    sky = next.sort((a, b) => a.x - b.x);
  }
  return out;
}

const fmtDate = (t) => new Date(t).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" });

// nodes -> { clusters, items, edges, cardW, cardH, width, height }. aspect = wanted width / height of the whole layout.
export function layoutClusters(nodes, { aspect = 1.7, gapMs = SESSION_GAP_MS } = {}) {
  const sessions = groupSessions(nodes, gapMs);
  const parts = sessions.map((s) => {
    const l = layoutSession(s);
    const cols = Math.max(MIN_COLS, l.cols);
    return { s, l, w: cols * (CARD_W + GAP_X) - GAP_X + 2 * PAD, h: HEAD + l.rows * (CARD_H + GAP_Y) - GAP_Y + 2 * PAD };
  });
  const widest = parts.reduce((m, p) => Math.max(m, p.w), 0);
  const area = parts.reduce((a, p) => a + (p.w + CLUSTER_GAP) * (p.h + CLUSTER_GAP), 0);
  const W = Math.max(widest, Math.round(Math.sqrt(area * 1.15 * Math.max(0.5, aspect))));
  const pos = packBoxes(parts, W);
  const clusters = [], items = [], edges = [];
  parts.forEach((p, i) => {
    const c = { id: p.s.id, x: pos[i].x, y: pos[i].y, w: p.w, h: p.h, count: p.s.count, start: p.s.start, end: p.s.end, topDomain: p.s.topDomain, date: fmtDate(p.s.end), items: [], edges: [] };
    for (const it of p.l.items) {
      const abs = { node: it.node, cluster: c.id, depth: it.depth, col: it.col, row: it.row, x: c.x + PAD + it.col * (CARD_W + GAP_X), y: c.y + HEAD + PAD + it.row * (CARD_H + GAP_Y) };
      c.items.push(abs); items.push(abs);
    }
    for (const e of p.l.edges) { const ed = { ...e, cluster: c.id }; c.edges.push(ed); edges.push(ed); }
    clusters.push(c);
  });
  const width = clusters.reduce((m, c) => Math.max(m, c.x + c.w), 0);
  const height = clusters.reduce((m, c) => Math.max(m, c.y + c.h), 0);
  return { clusters, items, edges, cardW: CARD_W, cardH: CARD_H, width, height };
}

// ---- viewport culling
export const viewRect = ({ scale, tx, ty }, vw, vh) => ({ x: -tx / scale, y: -ty / scale, w: vw / scale, h: vh / scale });
export const intersects = (a, b, margin = 0) => a.x < b.x + b.w + margin && a.x + a.w > b.x - margin && a.y < b.y + b.h + margin && a.y + a.h > b.y - margin;
export const visibleClusters = (clusters, view, margin = 0) => clusters.filter((c) => intersects(c, view, margin));
