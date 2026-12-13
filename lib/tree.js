// Pure logic for the dashboard tree: node limit, parent grouping, layout.
export const MAX_NODES = 300;
export const CARD_W = 190;
export const CARD_H = 140;
export const GAP_X = 60;
export const GAP_Y = 30;

const byTime = (a, b) => a.time - b.time || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

// Newest `max` nodes, returned oldest-first.
export function limitNodes(nodes, max = MAX_NODES) {
  const sorted = [...nodes].sort(byTime);
  return sorted.length > max ? sorted.slice(sorted.length - max) : sorted;
}

// Map parentId -> children (oldest first). Nodes whose parent is missing from
// the set (or is themselves) are returned as roots.
export function groupByParent(nodes) {
  const ids = new Set(nodes.map((n) => n.id));
  const children = new Map();
  const roots = [];
  for (const n of [...nodes].sort(byTime)) {
    if (n.parentId && n.parentId !== n.id && ids.has(n.parentId)) {
      if (!children.has(n.parentId)) children.set(n.parentId, []);
      children.get(n.parentId).push(n);
    } else {
      roots.push(n);
    }
  }
  return { children, roots };
}

// Deterministic layout. Rows: each leaf gets its own row, a parent shares the
// row of its first child (chains stay on one line), other children branch
// below. Columns: never left of the parent, never left of an older node,
// and strictly right of the previous card in the same row (older -> newer).
export function layoutTree(nodes, opts = {}) {
  const { cardW = CARD_W, cardH = CARD_H, gapX = GAP_X, gapY = GAP_Y } = opts;
  const { children, roots } = groupByParent(nodes);
  const sorted = [...nodes].sort(byTime);
  const visited = new Set();
  const row = new Map();
  const parentOf = new Map();
  const edges = [];
  let nextRow = 0;

  function assign(n) {
    visited.add(n.id);
    const kids = (children.get(n.id) || []).filter((k) => !visited.has(k.id));
    let r;
    if (!kids.length) {
      r = nextRow++;
    } else {
      r = null;
      for (const k of kids) {
        if (visited.has(k.id)) continue;
        edges.push({ from: n.id, to: k.id });
        parentOf.set(k.id, n.id);
        const kr = assign(k);
        if (r === null) r = kr;
      }
    }
    row.set(n.id, r);
    return r;
  }
  for (const r of roots) if (!visited.has(r.id)) assign(r);
  for (const n of sorted) if (!visited.has(n.id)) assign(n); // cycle leftovers

  const col = new Map();
  const rowLast = new Map();
  let prev = 0;
  let maxCol = 0;
  for (const n of sorted) {
    const pc = parentOf.has(n.id) && col.has(parentOf.get(n.id)) ? col.get(parentOf.get(n.id)) + 1 : 0;
    const rl = rowLast.has(row.get(n.id)) ? rowLast.get(row.get(n.id)) + 1 : 0;
    const c = Math.max(pc, rl, prev);
    col.set(n.id, c);
    rowLast.set(row.get(n.id), c);
    prev = c;
    if (c > maxCol) maxCol = c;
  }

  const items = sorted.map((n) => ({
    node: n,
    col: col.get(n.id),
    row: row.get(n.id),
    x: col.get(n.id) * (cardW + gapX),
    y: row.get(n.id) * (cardH + gapY),
  }));
  return {
    items,
    edges,
    cardW,
    cardH,
    width: nodes.length ? (maxCol + 1) * (cardW + gapX) - gapX : 0,
    height: nodes.length ? nextRow * (cardH + gapY) - gapY : 0,
  };
}

// Cheap change detector so the dashboard only re-renders when data changed.
export function signature(nodes) {
  let h = 0;
  for (const n of nodes) {
    const s = `${n.id}|${n.hasShot ? 1 : 0}|${n.shotStatus || ""}|${n.title || ""}|${n.parentId || ""}`;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  }
  return `${nodes.length}:${h}`;
}

// Fit transform. Scale never goes below minScale (default 25%). If the tree is
// still too big, show the newest end (right = newer, bottom = newest rows).
export function fitView(w, h, vw, vh, { pad = 30, minScale = 0.25, maxScale = 2.5 } = {}) {
  if (!w || !h || !vw || !vh) return { scale: 1, tx: pad, ty: pad };
  let scale = Math.min((vw - 2 * pad) / w, (vh - 2 * pad) / h, 1);
  scale = Math.min(maxScale, Math.max(minScale, scale));
  const tx = w * scale <= vw - 2 * pad ? (vw - w * scale) / 2 : vw - w * scale - pad;
  const ty = h * scale <= vh - 2 * pad ? (vh - h * scale) / 2 : vh - h * scale - pad;
  return { scale, tx, ty };
}
