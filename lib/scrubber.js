// Pure model for the timeline scrubber under the Strip. Positions are fractions 0..1
// across the bar, proportional to TIME (not to node index). No DOM.
import { clamp } from "./mobius.js";

const DAY = 86400000;
const HOUR = 3600000;
const startOfDay = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };

const startOfHourAfter = (t) => { const d = new Date(t); d.setMinutes(0, 0, 0); if (d.getTime() < t) d.setHours(d.getHours() + 1); return d.getTime(); }; // first local full hour >= t

// Marker scale from the whole span: under 2 days hours, under 14 days days, else weeks.
export const scrubScale = (spanMs) => (spanMs < 2 * DAY ? "hour" : spanMs < 14 * DAY ? "day" : "week");
export function markerLabel(unit, t) {
  const d = new Date(t);
  return unit === "hour" ? d.toLocaleTimeString([], { hour: "numeric" }) : d.toLocaleDateString([], { month: "short", day: "numeric" });
}
// Label every k-th marker so labels stay at least `minPx` apart.
export const labelEvery = (markerCount, widthPx, minPx = 56) => (markerCount <= 1 ? 1 : Math.max(1, Math.ceil(minPx / (Math.max(1, widthPx) / (markerCount - 1)))));

// times: node times, oldest first.
export function scrubberModel(times, { maxMarkers = 60 } = {}) {
  const n = times.length;
  if (!n) return { n: 0, min: 0, max: 0, span: 0, nodeFracs: [], markers: [], unit: "day" };
  const min = times[0], max = times[n - 1], span = max - min;
  const frac = (t) => (span > 0 ? clamp((t - min) / span, 0, 1) : n > 1 ? 0.5 : 0.5);
  const nodeFracs = times.map((t, i) => (span > 0 ? frac(t) : n > 1 ? i / (n - 1) : 0.5));
  // day markers for short spans, week markers (Mondays) for long ones; thinned to maxMarkers
  const unit = scrubScale(span);
  const markers = [];
  if (span > 0) {
    let t = unit === "hour" ? startOfHourAfter(min) : startOfDay(min);
    if (unit === "week") { const d = new Date(t); d.setDate(d.getDate() + ((8 - d.getDay()) % 7)); t = d.getTime(); }
    const next = (x) => { if (unit === "hour") return x + HOUR; const d = new Date(x); d.setDate(d.getDate() + (unit === "day" ? 1 : 7)); return d.getTime(); };
    const all = [];
    for (; t <= max && all.length < 5000; t = next(t)) if (t >= min) all.push(t);
    const every = Math.max(1, Math.ceil(all.length / maxMarkers));
    all.forEach((x, i) => { if (i % every === 0) markers.push({ t: x, frac: frac(x) }); });
  }
  return { n, min, max, span, nodeFracs, markers, unit };
}

// Float node position (0..n-1) -> bar fraction, interpolating between neighbouring nodes.
export function posToFrac(model, pos) {
  const { n, nodeFracs } = model;
  if (n <= 0) return 0;
  if (n === 1) return 0.5;
  const p = clamp(pos, 0, n - 1), i = Math.floor(p), f = p - i;
  return i >= n - 1 ? nodeFracs[n - 1] : nodeFracs[i] + (nodeFracs[i + 1] - nodeFracs[i]) * f;
}
// Bar fraction -> nearest node index (for click / drag).
export function fracToIndex(model, frac) {
  const { n, nodeFracs } = model;
  if (n <= 0) return -1;
  const f = clamp(frac, 0, 1);
  let best = 0, bd = Infinity;
  for (let i = 0; i < n; i++) { const d = Math.abs(nodeFracs[i] - f); if (d < bd) { bd = d; best = i; } }
  return best;
}
// Pointer x inside a bar of `width` px (with `pad` px at both ends) -> fraction.
export const xToFrac = (x, width, pad = 8) => (width - 2 * pad <= 0 ? 0 : clamp((x - pad) / (width - 2 * pad), 0, 1));
export const fracToX = (frac, width, pad = 8) => pad + clamp(frac, 0, 1) * Math.max(0, width - 2 * pad);
