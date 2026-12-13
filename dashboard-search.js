// AI search bar, embedding indexer and AI provider settings (dashboard only).
import { getEmbeddingKeys, getEmbeddingMap, putEmbedding } from "./lib/db.js";
import { getSettings, getEmbedConfig, setEmbedConfig } from "./lib/settings.js";
import { isExcluded } from "./lib/exclude.js";
import { parseTime } from "./lib/timeparse.js";
import { buildEmbedText, rankHybrid, rankByTime, tokenize, inRange, domainOf, DOC_PREFIX, QUERY_PREFIX } from "./lib/search.js";
import { embed, embedKey, activeModel, providerId, messageFor, validateApiConfig, EmbedError } from "./lib/embed.js";

const $ = (id) => document.getElementById(id);
const RETRY_MS = { ratelimit: 180000, default: 60000 };

let api = null;
let running = false;
let down = null; // { kind, at } after a provider failure; retried later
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

// ---------- indexer: lazy, one node at a time, with progress ----------
function setIndexStatus(t) { $("indexStatus").textContent = t; }

async function indexLoop() {
  if (running) return;
  if (down && Date.now() - down.at < (RETRY_MS[down.kind] || RETRY_MS.default)) return;
  running = true;
  try {
    const have = await getEmbeddingKeys();
    while (true) {
      const [s, cfg] = await Promise.all([getSettings(), getEmbedConfig()]);
      if (s.paused) { setIndexStatus("Indexing paused (recording is OFF)"); return; }
      if (cfg.provider === "api" && validateApiConfig(cfg)) { setIndexStatus("AI index: provider not configured"); return; }
      const key = embedKey(cfg);
      const nodes = api.getAllNodes().filter((n) => !isExcluded(n.url, s.excludeUser));
      const todo = nodes.filter((n) => have.get(n.id) !== key).sort((a, b) => b.time - a.time);
      const total = nodes.length;
      if (!todo.length) { setIndexStatus(total ? `AI index ready (${total})` : ""); return; }
      setIndexStatus(`Indexing ${total - todo.length}/${total}`);
      const n = todo[0];
      let vec;
      try {
        vec = await exclusive(() => embed(DOC_PREFIX + buildEmbedText(n), cfg));
      } catch (e) {
        down = { kind: e instanceof EmbedError ? e.kind : "http", at: Date.now() };
        setIndexStatus("AI index stopped");
        $("searchStatus").textContent = failMessage(e, cfg);
        return;
      }
      down = null;
      if (!api.getAllNodes().some((x) => x.id === n.id)) continue; // removed meanwhile
      await putEmbedding(n.id, vec, providerId(cfg), activeModel(cfg));
      have.set(n.id, key);
    }
  } finally {
    running = false;
  }
}
function kick() { indexLoop().catch((e) => console.warn("[ttw] index", e && e.message)); }

// ---------- search ----------
let lastResults = [];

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
    const n = r.node;
    const row = document.createElement("button");
    row.type = "button";
    row.className = "result";
    row.dataset.id = n.id;
    const t = document.createElement("span");
    t.className = "rt";
    t.textContent = n.title || n.url;
    const badge = n.sample ? " [SAMPLE]" : n.imported ? " [IMPORTED]" : "";
    const m = document.createElement("span");
    m.className = "rm";
    const when = new Date(n.time).toLocaleString([], { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
    m.textContent = `${domainOf(n.url)} · ${when}${badge} · ${r.score === null ? "in time range" : "match " + Math.round(Math.min(1, r.score) * 100) + "%"}`;
    const sm = document.createElement("span");
    sm.className = "rs";
    sm.textContent = (n.snippet || "").slice(0, 140) || "(no text snippet)";
    row.append(t, m, sm);
    box.append(row);
  }
  box.hidden = results.length === 0;
  api.setFound(new Set(results.map((r) => r.node.id)));
}

async function runSearch() {
  const q = $("q").value.trim();
  const status = $("searchStatus");
  if (!q) { clearResults(); status.textContent = ""; return; }
  const parsed = parseTime(q, new Date());
  const all = api.getAllNodes();
  const cand = all.filter((n) => inRange(n, parsed.range));
  const notes = [];
  if (parsed.range) notes.push(`Time filter: ${parsed.label}`);
  status.textContent = "Searching…";

  let results;
  if (!tokenize(parsed.rest).length) {
    results = rankByTime(cand);
    if (!parsed.range) notes.push("Type some words or a time phrase.");
  } else {
    const cfg = await getEmbedConfig();
    let queryVec = null;
    try {
      queryVec = await exclusive(() => embed(QUERY_PREFIX + parsed.rest, cfg));
      down = null;
      kick();
    } catch (e) {
      down = { kind: e instanceof EmbedError ? e.kind : "http", at: Date.now() };
      notes.push(failMessage(e, cfg));
    }
    let vectors = null;
    if (queryVec) {
      vectors = await getEmbeddingMap(embedKey(cfg));
      const missing = cand.filter((n) => !vectors.has(n.id)).length;
      if (missing) notes.push(`${missing} of ${cand.length} pages not indexed yet: keyword match only for those.`);
    }
    results = rankHybrid({ nodes: cand, vectors, queryVec, query: parsed.rest, limit: 5 });
  }
  if (!results.length) notes.push(cand.length ? "No matches." : "No pages in that time range.");
  status.textContent = notes.join(" · ");
  renderResults(results);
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
    down = null;
    msg.textContent = next.provider === "api"
      ? "Saved. Vectors from other providers/models are ignored; pages will be re-indexed."
      : "Saved. Using local Ollama. Pages will be re-indexed if the model differs.";
    kick();
  });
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
  await initProviderSettings();
  return { kick };
}
