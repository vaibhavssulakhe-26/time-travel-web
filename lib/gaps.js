// Research gap detection: facts and heuristic flags per thread. Pure; works without any LLM.
export const STALE_MS = 7 * 86400000;
export const SHALLOW_PAGES = 5;

// A compared pair is stored as "idA|idB" (sorted).
export const pairKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);

// True when any two pages of the thread were ever compared.
export function wasCompared(nodeIds, pairs) {
  if (!pairs || !pairs.size) return false;
  const ids = new Set(nodeIds);
  for (const k of pairs) { const [a, b] = k.split("|"); if (ids.has(a) && ids.has(b)) return true; }
  return false;
}

// facts: from threadFacts(). Returns [{ id, label, why }] for the flags that apply.
export function gapFlags(facts, { now = Date.now(), compared = false } = {}) {
  const f = [];
  if (facts.domains <= 1) f.push({ id: "single-source", label: "Single source", why: "All pages come from one website." });
  if (facts.lastTime != null && now - facts.lastTime > STALE_MS) f.push({ id: "stale", label: "Stale", why: "Nothing new for more than 7 days." });
  if (facts.pages < SHALLOW_PAGES) f.push({ id: "shallow", label: "Shallow", why: `Only ${facts.pages} pages so far.` });
  if (!compared) f.push({ id: "never-compared", label: "Never compared", why: "You never put two of these pages side by side." });
  return f;
}

export function gapRow(thread, facts, pairs, now) {
  const compared = wasCompared(thread.nodeIds, pairs);
  return { thread, facts, compared, flags: gapFlags(facts, { now, compared }) };
}
