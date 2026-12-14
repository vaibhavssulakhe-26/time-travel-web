// AI search bar, embedding indexer and AI provider settings (dashboard only).
import { getEmbeddingMap } from "./lib/db.js";
import { kickIndexer, resetIndexState } from "./lib/indexer.js";
import { getSettings, getEmbedConfig, setEmbedConfig } from "./lib/settings.js";
import { parseTime } from "./lib/timeparse.js";
import { searchMode, scoreLabel, buildEmbedText, rankByTime, inRange, domainOf, DOC_PREFIX, QUERY_PREFIX } from "./lib/search.js";
import { buildIndex, withNodeMap, rankSearch, queryTerms, highlightSegments, matchedWhere } from "./lib/rank.js";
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

function renderResults(results) {
  const box = $("searchResults");
  box.textContent = "";
  lastResults = results;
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
    const why = r.tier === "semantic" ? "matched by meaning" : r.tier === "partial" ? "some words: " + matchedWhere(r.matched) : matchedWhere(r.matched) ? "matched in " + matchedWhere(r.matched) : "";
    m.append(document.createTextNode(` · ${when}${badge} · ${scoreLabel(r.score)}${why ? " · " + why : ""}`));
    const sm = document.createElement("span");
    sm.className = "rs";
    markedText(sm, (n.snippet || "").slice(0, 140) || "(no text snippet)", r.terms || []);
    row.append(t, m, sm);
    box.append(row);
  }
  box.hidden = results.length === 0;
  api.setFound(new Set(results.map((r) => r.node.id)));
}

async function runSearchInner() {
  const q = $("q").value.trim();
  const status = $("searchStatus");
  if (!q) { clearResults(); status.textContent = ""; setChip(""); return; }
  const parsed = parseTime(q, new Date());
  const all = api.getAllNodes();
  let queryVec = null;
  const cand = all.filter((n) => inRange(n, parsed.range));
  const notes = [];
  if (parsed.range) notes.push(`Time filter: ${parsed.label}`);
  status.textContent = "Searching…";

  let results;
  const terms = queryTerms(parsed.rest);
  if (!terms.length) {
    results = rankByTime(cand);
    if (!parsed.range) notes.push("Type some words or a time phrase.");
  } else {
    const cfg = await getEmbedConfig();
    try {
      queryVec = await exclusive(() => embed(QUERY_PREFIX + parsed.rest, cfg));
      kick();
    } catch (e) {
      notes.push(failMessage(e, cfg));
    }
    let vectors = null;
    if (queryVec) {
      vectors = await getEmbeddingMap(embedKey(cfg));
      const missing = cand.filter((n) => !vectors.has(n.id)).length;
      if (missing) notes.push(`${missing} of ${cand.length} pages not indexed yet: keyword match only for those.`);
    }
    const ctx = api.getContext ? api.getContext() : null;
    const useCtx = !!(ctx && ctx.on && ctx.ids && ctx.ids.size);
    results = rankSearch({ index: indexFor(cand.length === all.length ? all : cand), vectors, queryVec, query: parsed.rest, limit: useCtx ? 40 : 5 });
    if (useCtx) { // context-aware: a small boost for the focused thread (pure function, loaded on demand)
      try { const S = await import("./lib/sessions.js"); results = S.applyContextBoost(results, ctx.ids).slice(0, 5); }
      catch { results = results.slice(0, 5); notes.push("Context boost unavailable."); }
    }
  }
  if (!results.length) {
    notes.push(!all.length ? "No pages saved yet. Browse a little or load sample data in Settings."
      : cand.length ? "No matches. Try other words, or remove the time phrase." : "No pages in that time range.");
  }
  setChip(searchMode({ queryVec, hasWords: terms.length > 0 }));
  status.textContent = notes.join(" · ");
  renderResults(results);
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
    const shown = api.onPick(row.dataset.id);
    $("searchResults").hidden = true; // close the sheet; the strip jumps to the page
    $("searchStatus").textContent = shown ? "" : "That page is older than the latest 300 and is not drawn in the tree; details are shown.";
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

// api: { getAllNodes(), onPick(id) -> bool, setFound(Set) }
export async function initSearch(a) {
  api = a;
  initSearchBar();
  watchIndexStatus();
  await initProviderSettings();
  return { kick, pick: (id) => api.onPick(id) };
}
