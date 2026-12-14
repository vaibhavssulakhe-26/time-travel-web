// All-years span helpers. Pure: no DOM, no storage. "All time" is the default everywhere; nothing here drops data.
const byTime = (a, b) => a.time - b.time || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export const ALL_TIME = Object.freeze({ kind: "all" });
export const isAllTime = (f) => !f || f.kind === "all" || f.kind === undefined;

// { first, last, years, count } over all nodes (null when empty).
export function spanOf(nodes) {
  if (!nodes.length) return null;
  let lo = Infinity, hi = -Infinity;
  for (const n of nodes) { if (n.time < lo) lo = n.time; if (n.time > hi) hi = n.time; }
  return { first: lo, last: hi, count: nodes.length, years: new Date(hi).getFullYear() - new Date(lo).getFullYear() + 1 };
}

// Year bands with month ticks, newest year first. Each month: { month 0-11, count, first, last } (first/last = visit times).
// Only months that contain pages are listed; a year band lists all 12 slots so ticks line up (count 0 = empty).
export function yearMonthOverview(nodes) {
  const years = new Map();
  for (const n of nodes) {
    const d = new Date(n.time), y = d.getFullYear(), m = d.getMonth();
    let Y = years.get(y);
    if (!Y) { Y = { year: y, count: 0, months: Array.from({ length: 12 }, (_, i) => ({ month: i, count: 0, first: null, last: null })) }; years.set(y, Y); }
    const M = Y.months[m];
    Y.count++; M.count++;
    if (M.first === null || n.time < M.first) M.first = n.time;
    if (M.last === null || n.time > M.last) M.last = n.time;
  }
  return [...years.values()].sort((a, b) => b.year - a.year);
}

// A click on a year jumps to its newest page, on a month to that month's newest page. Returns a time or null.
export const jumpTimeForYear = (overview, year) => { const Y = overview.find((y) => y.year === year); if (!Y) return null; let t = null; for (const m of Y.months) if (m.last !== null && (t === null || m.last > t)) t = m.last; return t; };
export const jumpTimeForMonth = (overview, year, month) => { const Y = overview.find((y) => y.year === year); const M = Y && Y.months[month]; return M && M.count ? M.last : null; };

// At most `max` nodes, oldest first, centred on the node nearest to `anchor` (null = the newest `max`).
// This is only a DRAWING window: the rest of the data stays untouched and reachable through the overview and search.
export function windowAround(nodes, anchor, max) {
  const sorted = [...nodes].sort(byTime);
  if (sorted.length <= max) return sorted;
  if (anchor === null || anchor === undefined || !Number.isFinite(anchor)) return sorted.slice(sorted.length - max);
  // nearest index by time (binary search)
  let lo = 0, hi = sorted.length - 1;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (sorted[mid].time < anchor) lo = mid + 1; else hi = mid; }
  let i = lo;
  if (i > 0 && Math.abs(sorted[i - 1].time - anchor) <= Math.abs(sorted[i].time - anchor)) i--;
  let start = i - Math.floor(max / 2);
  start = Math.max(0, Math.min(start, sorted.length - max));
  return sorted.slice(start, start + max);
}

// Optional date filter. It starts as All time. range: { start, end } in ms.
export function applyDateFilter(nodes, filter) {
  if (isAllTime(filter)) return nodes;
  const lo = Number(filter.start), hi = Number(filter.end);
  return nodes.filter((n) => (Number.isFinite(lo) ? n.time >= lo : true) && (Number.isFinite(hi) ? n.time <= hi : true));
}
export const filterLabel = (f) => (isAllTime(f) ? "All time" : `${new Date(f.start).toLocaleDateString()} to ${new Date(f.end).toLocaleDateString()}`);

// Short text for the overview header.
export function spanText(nodes) {
  const s = spanOf(nodes);
  if (!s) return "All time: no pages yet";
  const f = (t) => new Date(t).toLocaleDateString([], { year: "numeric", month: "short" });
  return `All time: ${s.count} page${s.count === 1 ? "" : "s"}, ${s.years} year${s.years === 1 ? "" : "s"} (${f(s.first)} to ${f(s.last)})`;
}

// Height (px) of a month tick: empty months are a thin dot; others grow with the square root of their share.
export function tickHeight(count, maxCount, { min = 3, max = 18 } = {}) {
  if (!(count > 0)) return 2;
  const share = maxCount > 0 ? Math.sqrt(Math.min(1, count / maxCount)) : 1;
  return Math.round(min + (max - min) * share);
}
export const monthName = (year, month) => new Date(year, month, 1).toLocaleDateString([], { month: "long", year: "numeric" });
