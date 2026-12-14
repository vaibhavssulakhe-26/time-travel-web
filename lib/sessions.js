// Sessions (time gaps) and research threads (topic clusters). Pure and deterministic; no storage, no network.
import { cosine, tokenize, domainOf } from "./search.js";

export const SESSION_GAP_MS = 30 * 60 * 1000;
export const MIN_THREAD_PAGES = 3;
export const MAX_CLUSTER_PAGES = 2000;
export const VECTOR_THRESHOLD = 0.62;
export const TEXT_THRESHOLD = 0.18;

const byTime = (a, b) => a.time - b.time || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

// A new session starts when the gap to the previous page is STRICTLY greater than gapMs.
// Returns [{ index, start, end, nodeIds }] oldest first.
export function sessionize(nodes, gapMs = SESSION_GAP_MS) {
  const out = [];
  let cur = null;
  for (const n of [...nodes].sort(byTime)) {
    if (!cur || n.time - cur.end > gapMs) { cur = { index: out.length, start: n.time, end: n.time, nodeIds: [] }; out.push(cur); }
    cur.end = n.time;
    cur.nodeIds.push(n.id);
  }
  return out;
}

const localDay = (t) => { const d = new Date(t); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; };

// ---- clustering
function meanAdd(sum, vec) { for (let i = 0; i < vec.length; i++) sum[i] += vec[i]; }

function sparseVec(n) {
  const m = new Map();
  for (const t of tokenize((n.title || "") + " " + (n.snippet || ""))) m.set(t, (m.get(t) || 0) + 1);
  const d = domainOf(n.url || "");
  if (d && !d.startsWith("hidden")) m.set("@" + d, 1.5); // the same site is a mild hint of the same topic
  return m;
}
function sparseCos(a, b) {
  let dot = 0, na = 0, nb = 0;
  for (const [, v] of a) na += v * v;
  for (const [, v] of b) nb += v * v;
  for (const [k, v] of a) { const w = b.get(k); if (w) dot += v * w; }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

// Deterministic greedy clustering: pages are visited oldest first (ties by id); each joins the most similar
// existing cluster if similarity >= threshold, otherwise starts a new one. Vector mode compares with the running
// mean vector, text mode with the summed word counts. Clusters with fewer than minPages pages are dropped.
// vectors: Map nodeId -> array. Falls back to words+domain when fewer than half of the pages have a vector.
export function clusterThreads(nodes, vectors, { threshold, minPages = MIN_THREAD_PAGES, max = MAX_CLUSTER_PAGES } = {}) {
  let list = [...nodes].sort(byTime);
  if (list.length > max) list = list.slice(list.length - max); // the newest `max` pages
  const have = vectors ? list.filter((n) => vectors.has(n.id)).length : 0;
  const useVec = list.length > 0 && have * 2 >= list.length;
  const th = threshold != null ? threshold : useVec ? VECTOR_THRESHOLD : TEXT_THRESHOLD;
  const clusters = [];
  for (const n of list) {
    let rep = null;
    if (useVec) { rep = vectors.get(n.id); if (!rep || !rep.length) continue; }
    else rep = sparseVec(n);
    let best = -1, bestSim = th;
    for (let i = 0; i < clusters.length; i++) {
      const c = clusters[i];
      const sim = useVec ? cosine(rep, c.sum) : sparseCos(rep, c.sum);
      if (sim >= bestSim && (sim > bestSim || best < 0)) { best = i; bestSim = sim; }
    }
    if (best < 0) {
      const sum = useVec ? Float64Array.from(rep) : new Map(rep);
      clusters.push({ sum, nodes: [n] });
    } else {
      const c = clusters[best];
      c.nodes.push(n);
      if (useVec) meanAdd(c.sum, rep);
      else for (const [k, v] of rep) c.sum.set(k, (c.sum.get(k) || 0) + v);
    }
  }
  const threads = clusters.filter((c) => c.nodes.length >= minPages).map((c) => {
    const nodeIds = c.nodes.map((n) => n.id);
    return { id: "t-" + nodeIds[0], nodeIds, title: threadTitle(c.nodes), start: c.nodes[0].time, end: c.nodes[c.nodes.length - 1].time, mode: useVec ? "vectors" : "words" };
  });
  threads.sort((a, b) => b.end - a.end || (a.id < b.id ? -1 : 1)); // most recently touched first
  return threads;
}

const TITLE_STOP = new Set("com org net www html http https new best top guide guides page pages review reviews how why does need really use using vs your you our get can will".split(" "));

// Title from the most frequent significant words (counted once per page, ties alphabetical). No LLM.
export function threadTitle(nodes, words = 3) {
  const df = new Map();
  for (const n of nodes) {
    const seen = new Set(tokenize((n.title || "") + " " + (n.snippet || "")).filter((t) => t.length > 2 && !TITLE_STOP.has(t) && !/^\d+$/.test(t)));
    for (const t of seen) df.set(t, (df.get(t) || 0) + 1);
  }
  const top = [...df].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, words).map((x) => x[0]);
  return top.length ? top.join(" · ") : "Untitled thread";
}

// Facts about one thread; works without any LLM.
export function threadFacts(thread, byId, gapMs = SESSION_GAP_MS) {
  const nodes = thread.nodeIds.map((id) => byId.get(id)).filter(Boolean).sort(byTime);
  const sessions = sessionize(nodes, gapMs);
  const days = new Set(nodes.map((n) => localDay(n.time)));
  const domains = new Set(nodes.map((n) => domainOf(n.url || "")).filter(Boolean));
  const last = nodes[nodes.length - 1] || null;
  return { nodes, pages: nodes.length, sessions: sessions.length, days: days.size, domains: domains.size, last, lastTime: last ? last.time : null, lastFive: nodes.slice(-5) };
}

// Context-aware search: a small additive boost for results inside the focused thread.
// Pure; takes ranked results [{node, score}] and returns a NEW array re-sorted by boosted score.
export const CONTEXT_WEIGHT = 0.08;
export function applyContextBoost(results, threadIds, weight = CONTEXT_WEIGHT) {
  if (!threadIds || !threadIds.size || !weight) return results;
  return results
    .map((r) => (r.score != null && threadIds.has(r.node.id) ? { ...r, score: r.score + weight, boosted: true } : r))
    .sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || b.node.time - a.node.time);
}

// Which thread to focus: the one containing the selected page, else the most recent.
export function pickFocusThread(threads, selectedId) {
  if (!threads.length) return null;
  return (selectedId && threads.find((t) => t.nodeIds.includes(selectedId))) || threads[0];
}

// A cheap signature so the thread computation can be cached until the data changes.
export function threadSignature(nodes, vectorCount, extra = "") {
  let h = 0;
  for (const n of nodes) { h = (h * 31 + n.time + n.id.length) % 2147483647; }
  return `${nodes.length}/${h}/${vectorCount}/${extra}`;
}

// Thread title for display. With Hide my data ON a thread that contains any of the user's own pages shows no words from them.
// cached: an optional AI title from the cache.
export function displayTitle(thread, byId, hide, cached = "") {
  if (hide && thread.nodeIds.some((id) => { const n = byId.get(id); return !n || n.sample !== true; })) return `Thread of ${thread.nodeIds.length} hidden pages`;
  return cached || thread.title;
}
