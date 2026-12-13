// Pure month grouping and positions for the left month rail. No DOM.
const monthIdx = (t) => { const d = new Date(t); return d.getFullYear() * 12 + d.getMonth(); };

// nodes: oldest first (as the strip holds them). Returns the months that contain data,
// NEWEST FIRST, each with the indices of its first and last node.
export function groupMonths(nodes) {
  const byIdx = new Map();
  nodes.forEach((n, i) => {
    const k = monthIdx(n.time);
    const g = byIdx.get(k);
    if (g) { g.lastIndex = i; g.count++; } else byIdx.set(k, { idx: k, firstIndex: i, lastIndex: i, count: 1 });
  });
  const list = [...byIdx.values()].sort((a, b) => b.idx - a.idx);
  const newestYear = list.length ? Math.floor(list[0].idx / 12) : 0;
  return list.map((g) => {
    const year = Math.floor(g.idx / 12), month = g.idx % 12;
    const label = new Date(year, month, 1).toLocaleDateString([], { month: "short" }) + (year !== newestYear ? ` '${String(year).slice(-2)}` : "");
    return { ...g, key: `${year}-${String(month + 1).padStart(2, "0")}`, year, month, label };
  });
}

// The month a node index belongs to (or null).
export function monthOfIndex(months, i) {
  return months.find((m) => i >= m.firstIndex && i <= m.lastIndex) || null;
}
// Clicking a month jumps to its newest page.
export const jumpIndexForMonth = (m) => (m ? m.lastIndex : -1);

// Vertical positions (px) for the rail: newest at the top, spacing proportional to the time
// between months, never closer than minGap (pushed apart, then squeezed to fit the height).
// `labelled[i]` is false for entries too crowded to carry a label (only the line tick shows).
export function railPositions(months, height, { pad = 18, minGap = 24, labelGap = 16 } = {}) {
  const n = months.length;
  if (!n) return { y: [], labelled: [] };
  const h = Math.max(2 * pad + 1, height);
  if (n === 1) return { y: [pad + (h - 2 * pad) / 2], labelled: [true] };
  const span = Math.max(1, months[0].idx - months[n - 1].idx);
  const y = months.map((m) => pad + ((months[0].idx - m.idx) / span) * (h - 2 * pad));
  for (let i = 1; i < n; i++) y[i] = Math.max(y[i], y[i - 1] + minGap);
  const last = y[n - 1];
  if (last > h - pad) for (let i = 0; i < n; i++) y[i] = pad + ((y[i] - pad) * (h - 2 * pad)) / (last - pad);
  const labelled = [];
  let prev = -Infinity;
  y.forEach((v, i) => { const ok = v - prev >= labelGap - 1e-9 || i === 0; labelled.push(ok); if (ok) prev = v; });
  return { y, labelled };
}
