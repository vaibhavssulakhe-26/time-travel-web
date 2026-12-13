// Pure logic for the compare panel: ancestors, lowest common ancestor, paths,
// time gap and keyword sets. `byId` is a Map of ALL nodes (not only the
// rendered 300), so ancestors outside the tree view still count.

// [node, parent, grandparent, ...]. Stops at a missing parent or a cycle.
export function ancestorChain(id, byId) {
  const chain = [];
  const seen = new Set();
  let cur = id;
  let end = "root"; // root | missing | cycle
  while (cur != null) {
    if (seen.has(cur)) { end = "cycle"; break; }
    const n = byId.get(cur);
    if (!n) { end = chain.length ? "missing" : "unknown"; break; }
    seen.add(cur);
    chain.push(cur);
    cur = n.parentId || null;
  }
  return { chain, end };
}

// Lowest common ancestor (a node counts as its own ancestor) and the paths
// LCA -> A and LCA -> B (both include the LCA). lca is null if none.
export function branchPaths(aId, bId, byId) {
  const A = ancestorChain(aId, byId).chain;
  const B = ancestorChain(bId, byId).chain;
  const inB = new Set(B);
  const lca = A.find((x) => inB.has(x)) ?? null;
  if (lca === null) return { lca: null, pathA: [], pathB: [] };
  const cut = (c) => c.slice(0, c.indexOf(lca) + 1).reverse();
  return { lca, pathA: cut(A), pathB: cut(B) };
}

const UNITS = [["day", 86400000], ["hour", 3600000], ["minute", 60000]];
// Human readable gap between two visits, e.g. "2 days 3 hours".
export function timeGap(a, b) {
  const ms = Math.abs((b ?? 0) - (a ?? 0));
  if (!Number.isFinite(ms)) return { ms: 0, text: "unknown", order: "same" };
  const order = b > a ? "after" : b < a ? "before" : "same";
  if (ms < 60000) return { ms, text: "under a minute", order };
  const parts = [];
  let rest = ms;
  for (const [name, size] of UNITS) {
    const q = Math.floor(rest / size);
    rest -= q * size;
    if (q && parts.length < 2) parts.push(`${q} ${name}${q === 1 ? "" : "s"}`);
  }
  return { ms, text: parts.join(" "), order };
}

export function domainOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, "").toLowerCase(); } catch { return ""; }
}
export function sameDomain(a, b) {
  const x = domainOf(a), y = domainOf(b);
  return !!x && x === y;
}

const STOP = new Set(("a about above after again all also am an and any are as at be because been before being below between both but by " +
  "can could did do does doing down during each few for from further had has have having he her here hers him his how i if in into is it its " +
  "just me more most my no nor not now of off on once only or other our out over own same she should so some such than that the their them " +
  "then there these they this those through to too under until up very was we were what when where which while who whom why will with would you your " +
  "com www http https html page home new").split(" "));

export function keywords(text, limit = 40) {
  const out = new Set();
  for (const w of String(text || "").toLowerCase().split(/[^a-z0-9]+/)) {
    if (w.length >= 3 && !STOP.has(w) && !/^\d+$/.test(w)) out.add(w);
    if (out.size >= limit) break;
  }
  return out;
}

export function compareKeywords(a, b, cap = 12) {
  const ka = keywords(`${a?.title || ""} ${a?.snippet || ""}`);
  const kb = keywords(`${b?.title || ""} ${b?.snippet || ""}`);
  const shared = [], onlyA = [], onlyB = [];
  for (const w of ka) (kb.has(w) ? shared : onlyA).push(w);
  for (const w of kb) if (!ka.has(w)) onlyB.push(w);
  return { shared: shared.slice(0, cap), onlyA: onlyA.slice(0, cap), onlyB: onlyB.slice(0, cap) };
}

// Edge keys ("from>to") along a path, for highlighting the tree.
export function pathEdges(path) {
  const out = [];
  for (let i = 0; i + 1 < path.length; i++) out.push(`${path[i]}>${path[i + 1]}`);
  return out;
}
