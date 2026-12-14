// Pure state transitions for demo mode, and the sample refresh plan.
import { generateSamples, generateYearSamples } from "./sample.js";
import { normalizeSource } from "./view.js";
import { normalizeLayout } from "./layout.js";

export const NO_DEMO = { active: false, prev: null };

export function sanitizeDemo(d) {
  if (!d || d.active !== true || !d.prev) return NO_DEMO;
  return { active: true, prev: { source: normalizeSource(d.prev.source), layout: normalizeLayout(d.prev.layout) } };
}

// current: { source, layout } at the moment the button is pressed.
// Pressing Prepare twice keeps the ORIGINAL previous values.
export function enterDemo(demo, current) {
  const d = sanitizeDemo(demo);
  const prev = d.active ? d.prev : { source: normalizeSource(current.source), layout: normalizeLayout(current.layout) };
  return { demo: { active: true, prev }, apply: { source: "sample", layout: "flow" } };
}

// apply is null when no demo was active (nothing to restore).
export function exitDemo(demo) {
  const d = sanitizeDemo(demo);
  return { demo: NO_DEMO, apply: d.active ? d.prev : null };
}

// Fresh samples dated from `now`. Only sample-flagged nodes are ever replaced.
export function planSamples(existing, now, { years = false } = {}) {
  const old = existing.filter((n) => n.sample === true).map((n) => n.id);
  return { removeIds: old, add: years ? generateYearSamples(now) : generateSamples(now) };
}

export function newestId(nodes) {
  let best = null;
  for (const n of nodes) if (!best || n.time > best.time) best = n;
  return best ? best.id : null;
}
