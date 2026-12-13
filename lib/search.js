// Pure search helpers: embed text, cosine, keyword score, hybrid ranking.
export const EMBED_MAX_CHARS = 800;
// nomic-embed-text task prefixes (applied by the caller, not part of the node text).
export const DOC_PREFIX = "search_document: ";
export const QUERY_PREFIX = "search_query: ";

const STOP = new Set(("a an the i me my we our you your that this those these of at in on for to and or but about from with into by as is was were be been am are it its " +
  "what which who where when how looked look saw see seen visited visit read reading remember found find show search page pages site website web thing one some any").split(" "));

export function domainOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return ""; }
}

// Text for a node = title + domain + snippet, truncated.
export function buildEmbedText(node, max = EMBED_MAX_CHARS) {
  const parts = [node.title || "", domainOf(node.url || ""), node.snippet || ""].filter(Boolean);
  return parts.join("\n").slice(0, max);
}

export function tokenize(s) {
  return String(s || "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((t) => t.length > 1 && !STOP.has(t));
}

export function cosine(a, b) {
  if (!a || !b || a.length !== b.length || !a.length) return 0;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  if (!na || !nb) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

// 0..1. Per term: title 3, url 1.5, snippet 1 (of 5.5); averaged over terms.
export function keywordScore(query, node) {
  const terms = [...new Set(Array.isArray(query) ? query : tokenize(query))];
  if (!terms.length) return 0;
  const title = (node.title || "").toLowerCase();
  const url = (node.url || "").toLowerCase();
  const snip = (node.snippet || "").toLowerCase();
  let total = 0;
  for (const t of terms) {
    total += (title.includes(t) ? 3 : 0) + (url.includes(t) ? 1.5 : 0) + (snip.includes(t) ? 1 : 0);
  }
  return total / (5.5 * terms.length);
}

export function inRange(node, range) {
  return !range || (node.time >= range.start && node.time <= range.end);
}

// Hybrid ranking. vectors: Map nodeId -> vector; queryVec may be null (keyword only).
// Returns [{ node, score (0..1), semantic (cosine|null), keyword }] best first.
export function rankHybrid({ nodes, vectors, queryVec, query, limit = 5 }) {
  const terms = tokenize(query);
  const out = [];
  for (const node of nodes) {
    const kw = keywordScore(terms, node);
    const vec = queryVec && vectors ? vectors.get(node.id) : null;
    const sem = vec ? Math.max(0, cosine(queryVec, vec)) : null;
    let score;
    if (sem !== null) score = 0.75 * sem + 0.25 * kw;
    else if (kw > 0) score = kw;
    else continue; // no vector and no keyword hit: nothing to show
    out.push({ node, score, semantic: sem, keyword: kw });
  }
  out.sort((a, b) => b.score - a.score || b.node.time - a.node.time);
  return out.slice(0, limit);
}

// Only a time phrase was typed: newest nodes in range.
export function rankByTime(nodes, limit = 5) {
  return [...nodes].sort((a, b) => b.time - a.time).slice(0, limit).map((node) => ({ node, score: null, semantic: null, keyword: 0 }));
}

// Only vectors produced by the same provider|model key are usable together.
export function vectorsForKey(records, key) {
  const m = new Map();
  for (const r of records) if (`${r.provider}|${r.model}` === key) m.set(r.nodeId, r.vec);
  return m;
}

// Which engine answered: "AI" (a query vector was available), "Keyword" (words, no AI), "Time" (only a time phrase).
export function searchMode({ queryVec, hasWords }) {
  if (!hasWords) return "Time";
  return queryVec ? "AI" : "Keyword";
}

export function scoreLabel(score) {
  return score === null ? "in time range" : `relevance (relative) ${Math.round(Math.min(1, score) * 100)}%`;
}
