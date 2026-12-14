// Precise keyword ranking for "1 to 3 words must land on the right page". Pure: no DOM, no storage, no network.
// Lowercase + Unicode normalise + strip diacritics, tokenise, light stemming, small stopword list, BM25 over weighted
// fields (title > domain > URL path > snippet), exact beats prefix, phrase boost, ALL terms first (AND) with partial
// matches ranked below. Recency is only a tie-breaker. Embeddings may only re-rank the top results (rankSearch).
import { cosine } from "./search.js";

export const FIELD_WEIGHTS = { title: 4, domain: 2.5, path: 1.6, snippet: 1 };
export const K1 = 1.2, B = 0.75;
export const PREFIX_WEIGHT = 0.6;     // a prefix hit counts 60% of an exact hit
export const MIN_AND = 3;             // fewer AND results than this: partial matches are added below them
export const RERANK_TOP = 20;         // embeddings may re-order at most this many keyword hits
const STOP = new Set("a an the of and or to in on for with is are was it at by from how what".split(" "));

export const normalize = (s) => String(s == null ? "" : s).normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase();

// Very light stemming: plurals and -ing only. Prefix matching covers the rest (baking -> bak matches bake).
export function stem(w) {
  let t = w;
  if (t.length > 4 && t.endsWith("ies")) t = t.slice(0, -3) + "y";
  else if (t.length > 4 && t.endsWith("sses")) t = t.slice(0, -2);
  else if (t.length > 3 && t.endsWith("s") && !/(ss|us|is)$/.test(t)) t = t.slice(0, -1);
  if (t.length > 5 && t.endsWith("ing")) { t = t.slice(0, -3); if (t.length > 2 && t[t.length - 1] === t[t.length - 2]) t = t.slice(0, -1); }
  return t;
}

const WORD = /[\p{L}\p{N}]+/gu;
export const words = (s) => normalize(s).match(WORD) || [];
export const tokens = (s) => words(s).map(stem);

// Query terms: stemmed, deduplicated, stopwords removed (kept when the query is only stopwords).
export function queryTerms(q) {
  const raw = words(q), all = raw.map(stem);
  const kept = all.filter((t, i) => !STOP.has(raw[i]));
  const list = kept.length ? kept : all;
  return [...new Set(list)];
}

function hostAndPath(url) {
  try { const u = new URL(url); return { host: u.hostname.replace(/^www\./, ""), path: decodeURIComponent(u.pathname) }; } catch { return { host: "", path: "" }; }
}

// ---- index
export function docFor(node) {
  const { host, path } = hostAndPath(node.url || "");
  const f = { title: tokens(node.title), domain: tokens(host), path: tokens(path), snippet: tokens(node.snippet) };
  return { node, f };
}
export function buildIndex(nodes) {
  const docs = nodes.map(docFor);
  const df = new Map();
  const len = { title: 0, domain: 0, path: 0, snippet: 0 };
  for (const d of docs) {
    const seen = new Set();
    for (const k of Object.keys(len)) { len[k] += d.f[k].length; for (const t of d.f[k]) seen.add(t); }
    for (const t of seen) df.set(t, (df.get(t) || 0) + 1);
  }
  const N = docs.length || 1;
  const avg = {}; for (const k of Object.keys(len)) avg[k] = Math.max(1, len[k] / N);
  return { docs, df, N, avg };
}

const idf = (index, term) => { const d = index.df.get(term) || 0; return Math.log(1 + (index.N - d + 0.5) / (d + 0.5)); };

// count of exact and prefix hits of `term` in a token list
function hits(list, term) {
  let ex = 0, pre = 0;
  for (const t of list) { if (t === term) ex++; else if (term.length >= 2 && t.startsWith(term)) pre++; }
  return { ex, pre };
}
// does the term sequence occur in a row in the token list (exact, the last one may be a prefix)?
function hasPhrase(list, terms) {
  if (terms.length < 2) return false;
  outer: for (let i = 0; i + terms.length <= list.length; i++) {
    for (let j = 0; j < terms.length; j++) {
      const t = list[i + j], q = terms[j];
      if (!(t === q || (j === terms.length - 1 && q.length >= 2 && t.startsWith(q)))) continue outer;
    }
    return true;
  }
  return false;
}

// Score one document. Returns null when no term matches at all.
export function scoreDoc(index, doc, terms) {
  const matched = {}, termHit = new Set();
  let score = 0;
  for (const term of terms) {
    const w = idf(index, term);
    for (const field of Object.keys(FIELD_WEIGHTS)) {
      const list = doc.f[field];
      if (!list.length) continue;
      const { ex, pre } = hits(list, term);
      if (!ex && !pre) continue;
      termHit.add(term);
      (matched[field] || (matched[field] = [])).push(term);
      const tf = ex + PREFIX_WEIGHT * pre;
      score += FIELD_WEIGHTS[field] * w * ((tf * (K1 + 1)) / (tf + K1 * (1 - B + (B * list.length) / index.avg[field])));
    }
  }
  if (!termHit.size) return null;
  if (terms.length > 1) { // exact phrase: a strong boost in the title, a smaller one in the text
    if (hasPhrase(doc.f.title, terms)) score *= 1.6;
    if (hasPhrase(doc.f.snippet, terms)) score *= 1.25;
  }
  return { score, matched, hitCount: termHit.size, all: termHit.size === terms.length };
}

const EPS = 1e-9;
// Keyword results, best first: [{ node, score, tier: "all"|"partial", matched, terms }].
// ALL terms first; only when fewer than minAnd pages match all terms are partial matches added below them.
export function rankKeyword(index, query, { limit = 5, minAnd = MIN_AND } = {}) {
  const terms = queryTerms(query);
  if (!terms.length) return [];
  const all = [], part = [];
  for (const d of index.docs) {
    const r = scoreDoc(index, d, terms);
    if (!r) continue;
    (r.all ? all : part).push({ node: d.node, score: r.score, tier: r.all ? "all" : "partial", matched: r.matched, hitCount: r.hitCount, terms });
  }
  const cmp = (a, b) => (Math.abs(b.score - a.score) > EPS ? b.score - a.score : b.node.time - a.node.time); // recency only breaks ties
  all.sort(cmp);
  let out = all;
  if (all.length < minAnd) { part.sort((a, b) => b.hitCount - a.hitCount || cmp(a, b)); out = all.concat(part); }
  return out.slice(0, limit);
}

const relative = (list) => { const top = list.length ? Math.max(...list.map((r) => r.score)) : 0; return list.map((r) => ({ ...r, score: top > 0 ? Math.min(1, r.score / top) : 0 })); };

// Search = keyword ranking first. A query vector (local AI) may only re-order the top RERANK_TOP keyword hits among
// themselves; it never removes or demotes an exact (all-terms) hit below the rest. Pages with no keyword hit can still be
// found by meaning, but only after the keyword hits. Without vectors the result is the pure keyword ranking.
export function rankSearch({ index, vectors, queryVec, query, limit = 5, minAnd = MIN_AND, rerankTop = RERANK_TOP }) {
  const kw = rankKeyword(index, query, { limit: Math.max(limit, 200), minAnd });
  const semOf = (n) => { const v = queryVec && vectors ? vectors.get(n.id) : null; return v ? Math.max(0, cosine(queryVec, v)) : null; };
  if (!queryVec) return relative(kw).slice(0, limit).map((r) => ({ ...r, semantic: null, keyword: r.score }));
  const rel = relative(kw);
  const withSem = rel.map((r) => ({ ...r, keyword: r.score, semantic: semOf(r.node) }));
  const andHits = withSem.filter((r) => r.tier === "all");
  const rest = withSem.filter((r) => r.tier !== "all");
  const blend = (r) => (r.semantic === null ? r.keyword : 0.65 * r.keyword + 0.35 * r.semantic);
  const top = andHits.slice(0, rerankTop).sort((a, b) => blend(b) - blend(a) || b.node.time - a.node.time);
  const ordered = top.concat(andHits.slice(rerankTop));
  if (ordered.length >= limit) return ordered.slice(0, limit).map((r) => ({ ...r, score: blend(r) }));
  // fill the remaining slots: partial keyword hits and meaning-only hits, best blended score first
  const seen = new Set(ordered.map((r) => r.node.id));
  const extra = rest.map((r) => ({ ...r, score: blend(r) }));
  if (vectors) {
    for (const [id, v] of vectors) {
      if (seen.has(id) || extra.some((e) => e.node.id === id)) continue;
      const node = index.byId ? index.byId.get(id) : null;
      if (!node) continue;
      const sem = Math.max(0, cosine(queryVec, v));
      extra.push({ node, score: 0.75 * sem, semantic: sem, keyword: 0, tier: "semantic", matched: {}, terms: queryTerms(query) });
    }
  }
  extra.sort((a, b) => b.score - a.score || b.node.time - a.node.time);
  return ordered.map((r) => ({ ...r, score: blend(r) })).concat(extra).slice(0, limit);
}
export function withNodeMap(index) { index.byId = new Map(index.docs.map((d) => [d.node.id, d.node])); return index; }

// ---- showing why a result matched
// Splits text into [{ text, hit }] so the caller can wrap the hits in <mark> (as DOM nodes, never as HTML).
export function highlightSegments(text, terms) {
  const s = String(text == null ? "" : text);
  const out = [];
  let last = 0;
  for (const m of s.matchAll(WORD)) {
    const w = stem(normalize(m[0]));
    const hit = terms.some((t) => w === t || (t.length >= 2 && w.startsWith(t)));
    if (!hit) continue;
    if (m.index > last) out.push({ text: s.slice(last, m.index), hit: false });
    out.push({ text: m[0], hit: true });
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push({ text: s.slice(last), hit: false });
  return out.length ? out : [{ text: s, hit: false }];
}
// Short "matched in" text: "title, domain" ordered by field importance.
export function matchedWhere(matched) {
  return ["title", "domain", "path", "snippet"].filter((f) => matched && matched[f] && matched[f].length).map((f) => (f === "path" ? "URL" : f)).join(", ");
}
