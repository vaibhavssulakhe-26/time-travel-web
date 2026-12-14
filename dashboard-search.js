// AI search bar, embedding indexer and AI provider settings (dashboard only).
import { getEmbeddingMap } from "./lib/db.js";
import { kickIndexer, resetIndexState } from "./lib/indexer.js";
import { getSettings, getEmbedConfig, setEmbedConfig } from "./lib/settings.js";
import { searchMode, buildEmbedText, domainOf, DOC_PREFIX, QUERY_PREFIX } from "./lib/search.js";
import { searchHonest, strengthText, understandQuery } from "./lib/query.js";
import { redactText } from "./lib/redact.js";
import { buildIndex, withNodeMap, highlightSegments, matchedWhere } from "./lib/rank.js";
import { embed, embedKey, messageFor, validateApiConfig, testConnection, EmbedError } from "./lib/embed.js";

const $ = (id) => document.getElementById(id);

let api = null;
let chain = Promise.resolve();

// All embedding calls go through one queue: never two at once.
function exclusive(fn) {
  const run = chain.then(fn);
  chain = run.catch(() => {});
  return run;
}

function failMessage(e, cfg) {
  if (e instanceof EmbedError) return messageFor(e.kind, cfg.provider, e.kind === "config" ? e.message : "");
  return "AI search error. Using keyword search.";
}

// ---------- indexer: runs in the background (service worker and here, one at a time via a Web Lock) ----------
function setIndexStatus(t) { $("indexStatus").textContent = t; }
function kick() { kickIndexer().catch((e) => console.warn("[ttw] index", e && e.message)); }
async function watchIndexStatus() {
  try { const { indexStatus } = await chrome.storage.local.get("indexStatus"); if (indexStatus) setIndexStatus(indexStatus.text); } catch {}
  chrome.storage.onChanged.addListener((ch, area) => { if (area === "local" && ch.indexStatus && ch.indexStatus.newValue) setIndexStatus(ch.indexStatus.newValue.text); });
}

// ---------- search ----------
let lastResults = [];
// The keyword index is built once per data set (the array identity changes when the dashboard reloads the data).
const indexCache = new WeakMap();
function indexFor(nodes) { let i = indexCache.get(nodes); if (!i) { i = withNodeMap(buildIndex(nodes)); indexCache.set(nodes, i); } return i; }
// Text with the matched words wrapped in <mark>, built from DOM nodes (never HTML).
function markedText(el, text, terms) {
  for (const s of highlightSegments(text, terms)) {
    if (s.hit) { const mk = document.createElement("mark"); mk.textContent = s.text; el.append(mk); } else el.append(document.createTextNode(s.text));
  }
}

function clearResults() {
  lastResults = [];
  $("searchResults").hidden = true;
  $("searchResults").textContent = "";
  api.setFound(new Set());
}

// What the user has widened or narrowed for the CURRENT query text. A new query starts clean: no date chip removed, Context not forced.
let opts = { rangeOff: false, noContext: false, text: "" };
const btn = (text, cls, fn) => { const b = document.createElement("button"); b.type = "button"; b.className = cls; b.textContent = text; b.addEventListener("click", fn); return b; };
const topDomains = (ids, nodes, k = 3) => { const c = new Map(); for (const n of nodes) if (ids.has(n.id)) { const d = domainOf(n.url) || "unknown"; c.set(d, (c.get(d) || 0) + 1); } return [...c].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, k).map((x) => x[0]); };

// The header above the results: what was applied (date range, context), each with a one-click remove, and what was found.
function searchHeader(res, ctxInfo) {
  const head = document.createElement("div");
  head.className = "searchHead";
  const state = document.createElement("span");
  state.className = "ctxState";
  state.textContent = ctxInfo ? "Context: ON" : "Context: OFF";
  head.append(state);
  if (ctxInfo) head.append(btn(`context: ${ctxInfo.domains.join(", ")} ✕`, "chip", () => { opts.noContext = true; runSearch().catch(console.warn); })); // one click: search without it
  if (res.range) head.append(btn(`${res.label} ✕`, "chip", () => { opts.rangeOff = true; runSearch().catch(console.warn); }));
  if (res.dateRemoved) { const t = document.createElement("span"); t.className = "ctxState"; t.textContent = "All time"; head.append(t); }
  return head;
}
function noMatchPanel(res, q) {
  const p = document.createElement("div");
  p.className = "noMatch";
  const msg = document.createElement("p");
  msg.textContent = res.status === "topic"
    ? "Add a topic to search for, for example “dog” or “sourdough starter”. Words like about, this and searched are ignored."
    : `No good match for “${res.words.join(" ")}”${res.range ? " in " + res.label : ""}.`;
  p.append(msg);
  if (res.offer.allDomains) p.append(btn("Search all domains", "chip", () => { if (api.widen) api.widen(); opts.noContext = true; runSearch().catch(console.warn); }));
  if (res.offer.allTime) p.append(btn("Search all time", "chip", () => { opts.rangeOff = true; runSearch().catch(console.warn); }));
  return p;
}

function renderResults(res, ctxInfo, q) {
  const box = $("searchResults");
  box.textContent = "";
  const results = res.results;
  lastResults = results;
  box.append(searchHeader(res, ctxInfo));
  if (!results.length || (res.offer.allDomains || res.offer.allTime)) box.append(noMatchPanel(res, q)); // nothing strong: say so and offer to widen
  for (const r of results) {
    const n = api.mask ? api.mask(r.node) : r.node;
    const row = document.createElement("button");
    row.type = "button";
    row.className = "result";
    row.dataset.id = n.id;
    const t = document.createElement("span");
    t.className = "rt";
    markedText(t, n.title || n.url, r.terms || []);
    const badge = n.sample ? " [SAMPLE]" : n.imported ? " [IMPORTED]" : "";
    const m = document.createElement("span");
    m.className = "rm";
    const when = new Date(n.time).toLocaleString([], { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
    markedText(m, domainOf(n.url), r.terms || []);
    const why = r.tier === "semantic" ? "matched by meaning" : r.tier === "partial" ? "some words: " + matchedWhere(r.matched) : r.tier === "time" ? "in the time range" : matchedWhere(r.matched) ? "matched in " + matchedWhere(r.matched) : "";
    m.append(document.createTextNode(` · ${when}${badge} · ${strengthText(r.strength) || "in the time range"}${why ? " · " + why : ""}`));
    const sm = document.createElement("span");
    sm.className = "rs";
    markedText(sm, (n.snippet || "").slice(0, 140) || "(no text snippet)", r.terms || []);
    row.append(t, m, sm);
    box.append(row);
  }
  box.hidden = false;
  api.setFound(new Set(results.map((r) => r.node.id)));
}

async function runSearchInner() {
  const q = $("q").value.trim();
  const status = $("searchStatus");
  if (!q) { clearResults(); status.textContent = ""; setChip(""); return; }
  if (q !== opts.text) opts = { rangeOff: false, noContext: false, text: q }; // a new query starts with nothing removed
  const all = api.getAllNodes();
  const U = understandQuery(q, new Date());
  const notes = [];
  status.textContent = "Searching…";
  // Context is a one-search choice: it applies only if the user turned it on since the last search, and is switched OFF afterwards.
  const ctx = !opts.noContext && api.getContext ? api.getContext() : null;
  const ctxOn = !!(ctx && ctx.on && ctx.ids && ctx.ids.size);
  const ctxInfo = ctxOn ? { domains: topDomains(ctx.ids, all) } : null;
  let queryVec = null, vectors = null;
  if (U.terms.length) {
    const cfg = await getEmbedConfig();
    try {
      queryVec = await exclusive(() => embed(QUERY_PREFIX + redactText(U.contentText), cfg)); // only the content words, with sensitive patterns masked
      kick();
    } catch (e) { notes.push(failMessage(e, cfg)); }
    if (queryVec) {
      vectors = await getEmbeddingMap(embedKey(cfg));
      const missing = all.filter((n) => !vectors.has(n.id)).length;
      if (missing) notes.push(`${missing} of ${all.length} pages not indexed yet: keyword match only for those.`);
    }
  }
  const res = searchHonest({ nodes: all, query: q, now: new Date(), vectors, queryVec, context: ctxOn ? ctx : null, rangeOff: opts.rangeOff, limit: 5, indexFor, sourceNarrowed: !!(api.getSource && api.getSource() !== "all") });
  if (!all.length) notes.push("No pages saved yet. Browse a little or load sample data in Settings.");
  setChip(searchMode({ queryVec, hasWords: U.terms.length > 0 }));
  status.textContent = notes.join(" · ");
  renderResults(res, ctxInfo, q);
  if (ctxOn && api.clearContext) api.clearContext(); // the next search starts with Context OFF
  if (res.results.length && res.results[0].strength === "Strong") api.onPick(res.results[0].node.id, { auto: true }); // only a strong best match is focused automatically
}

function setChip(mode) {
  const c = $("modeChip");
  c.hidden = !mode;
  c.textContent = mode || "";
  c.title = mode === "AI" ? "Ranked with the embedding model plus keywords" : mode === "Keyword" ? "AI unavailable: ranked by keywords and the time phrase only" : "Only a time phrase: newest pages in that range";
  c.dataset.mode = mode || "";
}

async function runSearch() {
  try { await runSearchInner(); } catch (e) {
    $("searchStatus").textContent = "Search failed: " + (e && e.message ? e.message : "unknown error") + ". Nothing was changed.";
    setChip("");
    console.warn("[ttw] search failed");
  }
}

function initSearchBar() {
  $("qGo").addEventListener("click", () => runSearch().catch(console.warn));
  $("q").addEventListener("keydown", (e) => {
    if (e.key === "Enter") runSearch().catch(console.warn);
    else if (e.key === "Escape") { $("q").value = ""; clearResults(); $("searchStatus").textContent = ""; }
  });
  $("searchResults").addEventListener("click", (e) => {
    const row = e.target.closest(".result");
    if (!row) return;
    api.onPick(row.dataset.id);
    $("searchResults").hidden = true; // close the sheet; the view flies to the page
    $("searchStatus").textContent = "";
  });
}

// ---------- AI provider settings ----------
async function initProviderSettings() {
  const msg = $("aiMsg");
  const cfgToUi = async () => {
    const c = await getEmbedConfig();
    $("provOllama").checked = c.provider === "ollama";
    $("provApi").checked = c.provider === "api";
    $("apiBase").value = c.baseUrl;
    $("apiModel").value = c.model;
    $("apiKey").value = "";
    $("apiKey").placeholder = c.apiKey ? "•••••••• (saved; leave empty to keep)" : "paste key";
    $("clearKey").hidden = !c.apiKey;
    $("apiFields").hidden = c.provider !== "api";
  };
  await cfgToUi();
  for (const id of ["provOllama", "provApi"]) {
    $(id).addEventListener("change", () => { $("apiFields").hidden = !$("provApi").checked; });
  }
  $("saveAi").addEventListener("click", async () => {
    const old = await getEmbedConfig();
    const next = {
      provider: $("provApi").checked ? "api" : "ollama",
      baseUrl: $("apiBase").value.trim(),
      model: $("apiModel").value.trim(),
      apiKey: $("apiKey").value.trim() || old.apiKey, // empty = keep the saved key
    };
    if (next.provider === "api") {
      const bad = validateApiConfig(next);
      if (bad) { msg.textContent = bad; return; }
    }
    await setEmbedConfig(next);
    await cfgToUi(); // clears the key box; the key is shown only masked
    await resetIndexState();
    msg.textContent = next.provider === "api"
      ? "Saved. Vectors from other providers/models are ignored; pages will be re-indexed."
      : "Saved. Using local Ollama. Pages will be re-indexed if the model differs.";
    kick();
  });
  const runTest = async (btn) => {
    const old = await getEmbedConfig();
    const cfg = $("provApi").checked
      ? { provider: "api", baseUrl: $("apiBase").value.trim(), model: $("apiModel").value.trim(), apiKey: $("apiKey").value.trim() || old.apiKey }
      : { provider: "ollama", baseUrl: "", model: "", apiKey: "" };
    btn.disabled = true;
    $("testMsg").textContent = "Testing…";
    const r = await testConnection(cfg); // never throws; aborts after 15 s
    $("testMsg").textContent = r.message;
    $("testMsg").className = r.ok ? "hint ok" : "hint warn";
    btn.disabled = false;
    if (r.ok) { await resetIndexState(); kick(); }
  };
  $("testOllama").addEventListener("click", (e) => runTest(e.currentTarget));
  $("testApi").addEventListener("click", (e) => runTest(e.currentTarget));
  $("clearKey").addEventListener("click", async () => {
    await setEmbedConfig({ apiKey: "" });
    await cfgToUi();
    msg.textContent = "API key removed.";
  });
}

// api: { getAllNodes(), onPick(id), setFound(Set), getContext(), clearContext(), widen(), getSource() }
export async function initSearch(a) {
  api = a;
  initSearchBar();
  watchIndexStatus();
  await initProviderSettings();
  return { kick, pick: (id) => api.onPick(id) };
}
