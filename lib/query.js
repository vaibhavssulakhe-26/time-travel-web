// Query understanding and honest results. Pure: no DOM, no storage; the reference date is injectable.
//  1. date phrases become a date range and are removed from the words;
//  2. filler and intent words are removed (lib/stopwords.js); what is left are the content terms;
//  3. results must pass a minimum bar and are labelled Strong or Possible, never a percentage.
import { parseTime } from "./timeparse.js";
import { FILLER } from "./stopwords.js";
import { words, stem, buildIndex, withNodeMap, rankSearch } from "./rank.js";
import { applyContextBoost } from "./sessions.js";
import { inRange } from "./search.js";

const DAY = 86400000;
const sod = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
const eod = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999).getTime();
const fmt = (t) => new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
const labelOf = (name, r) => `${name} (${fmt(r.start)} – ${fmt(r.end)})`;

// parseTime (today, yesterday, N days/weeks/months ago, last week/month/year, in <month>) plus this week / this month / this year.
export function parseDate(text, now = new Date()) {
  const src = String(text || ""), low = src.toLowerCase(), d = new Date(now);
  const m = low.match(/\bthis\s+(week|month|year)\b/);
  if (m) {
    let range;
    if (m[1] === "week") { const dow = (d.getDay() + 6) % 7, mon = sod(d) - dow * DAY; range = { start: mon, end: eod(new Date(mon + 6 * DAY)) }; }
    else if (m[1] === "month") range = { start: new Date(d.getFullYear(), d.getMonth(), 1).getTime(), end: new Date(d.getFullYear(), d.getMonth() + 1, 0, 23, 59, 59, 999).getTime() };
    else range = { start: new Date(d.getFullYear(), 0, 1).getTime(), end: new Date(d.getFullYear(), 11, 31, 23, 59, 59, 999).getTime() };
    const rest = (src.slice(0, m.index) + " " + src.slice(m.index + m[0].length)).replace(/\s+/g, " ").trim();
    return { range, label: labelOf(`this ${m[1]}`, range), rest };
  }
  return parseTime(src, now);
}

// -> { range, label, terms (stemmed content terms), words (as typed, content only), contentText, removed, needsTopic, timeOnly }
export function understandQuery(q, now = new Date()) {
  const d = parseDate(q, now);
  const removed = [], content = [];
  for (const w of words(d.rest)) (FILLER.has(w) ? removed : content).push(w);
  const terms = [...new Set(content.map(stem))];
  return { range: d.range, label: d.label, terms, words: [...new Set(content)], contentText: content.join(" "), removed, needsTopic: terms.length === 0 && !d.range, timeOnly: terms.length === 0 && !!d.range };
}

// ---- honest results
export const SEM_STRONG = 0.72, SEM_MIN = 0.58;   // cosine bars for results found only by meaning (local embeddings)
// "Strong": every content term matched. "Possible": at least half of the terms matched, in the title, site or address (or two or more
// terms anywhere). Anything weaker is dropped, never shown as a weak match.
export function classify(r, termCount) {
  if (!r) return null;
  if (r.tier === "all") return "Strong";
  if (r.tier === "partial") {
    const frac = (r.hitCount || 0) / Math.max(1, termCount);
    const strongField = !!(r.matched && (r.matched.title || r.matched.domain || r.matched.path));
    return frac >= 0.5 && (strongField || (r.hitCount || 0) >= 2) ? "Possible" : null;
  }
  if (r.tier === "semantic") return r.semantic >= SEM_STRONG ? "Strong" : r.semantic >= SEM_MIN ? "Possible" : null;
  return null;
}
export const strengthText = (s) => (s === "Strong" ? "Strong match" : s === "Possible" ? "Possible match" : "");

// One search. nodes: the pages that may be searched (already narrowed by Source / Hide). indexFor(list) may cache the keyword index.
// context: { on, ids:Set } is a ranking BOOST only (it never removes a page). rangeOff: the user removed the date chip.
export function searchHonest({ nodes, query, now = new Date(), vectors = null, queryVec = null, context = null, rangeOff = false, limit = 5, indexFor = null, sourceNarrowed = false }) {
  const U = understandQuery(query, now);
  const range = rangeOff ? null : U.range;
  const base = { terms: U.terms, words: U.words, removed: U.removed, range, label: range ? U.label : null, dateRemoved: rangeOff && !!U.range };
  if (U.needsTopic) return { ...base, status: "topic", results: [], offer: { allTime: false, allDomains: false } };
  const cand = range ? nodes.filter((n) => inRange(n, range)) : nodes;
  const ctxOn = !!(context && context.on && context.ids && context.ids.size);
  let results = [];
  if (U.terms.length) {
    const index = indexFor ? indexFor(cand) : withNodeMap(buildIndex(cand));
    results = rankSearch({ index, vectors, queryVec, query: U.contentText, limit: ctxOn ? 40 : limit * 4 });
    if (ctxOn) results = applyContextBoost(results, context.ids);
    results = results.map((r) => ({ ...r, strength: classify(r, U.terms.length) })).filter((r) => r.strength).slice(0, limit);
  } else { // only a date phrase: the newest pages in that range (not random, and not ranked by words)
    results = [...cand].sort((a, b) => b.time - a.time).slice(0, limit).map((node) => ({ node, score: null, tier: "time", strength: "Possible", matched: {}, terms: [] }));
  }
  const anyStrong = results.some((r) => r.strength === "Strong") || (U.timeOnly && results.length > 0);
  const status = results.length ? (U.timeOnly ? "time" : "ok") : "none";
  return {
    ...base, status, results, contextOn: ctxOn, anyStrong,
    // offers: widen the search when it was narrowed and nothing strong came back
    offer: { allTime: !!range && !anyStrong, allDomains: (ctxOn || sourceNarrowed) && !anyStrong },
  };
}
