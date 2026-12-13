import { getAllNodes, getShot, addNodesBulk, deleteSampleNodes } from "./lib/db.js";
import { getSettings, setSettings } from "./lib/settings.js";
import { normalizeUserEntries } from "./lib/exclude.js";
import { limitNodes, layoutTree, signature, fitView, MAX_NODES } from "./lib/tree.js";
import { historyToNodes } from "./lib/importer.js";
import { generateSamples } from "./lib/sample.js";
import { initSearch } from "./dashboard-search.js";
import { initCompare } from "./dashboard-compare.js";

const $ = (id) => document.getElementById(id);
const reduceMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const SVG_NS = "http://www.w3.org/2000/svg";
const POLL_MS = 3000;

const state = {
  nodes: [], all: [], pos: new Map(), found: new Set(), byId: new Map(), layout: null, sig: "", total: 0,
  selectedId: null, view: "tree", scale: 1, tx: 0, ty: 0, fitted: false,
};

// ---------- settings: recording toggle, exclude list, theme ----------
function applyTheme(theme) {
  const eff = theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  if (theme) document.documentElement.dataset.theme = theme;
  else delete document.documentElement.dataset.theme;
  $("theme").textContent = eff === "dark" ? "☀" : "☾"; // shows the theme you will switch to
  $("theme").title = eff === "dark" ? "Switch to light theme" : "Switch to dark theme";
  state.effTheme = eff;
}

async function initSettings() {
  const s = await getSettings();
  applyTheme(s.theme);
  $("theme").addEventListener("click", async () => {
    const next = state.effTheme === "dark" ? "light" : "dark";
    await setSettings({ theme: next });
    applyTheme(next);
  });

  const pause = $("pause");
  const show = (paused) => {
    pause.setAttribute("aria-pressed", String(!paused));
    pause.textContent = paused ? "Recording: OFF" : "Recording: ON";
  };
  show(s.paused);
  pause.addEventListener("click", async () => {
    const paused = pause.getAttribute("aria-pressed") === "true"; // currently ON -> turn OFF
    await setSettings({ paused });
    show((await getSettings()).paused);
  });

  $("exclude").value = s.excludeUser.join("\n");
  $("saveExclude").addEventListener("click", async () => {
    const list = normalizeUserEntries($("exclude").value);
    await setSettings({ excludeUser: list });
    $("saved").textContent = `Saved (${list.length} entries)`;
  });
}

// ---------- helpers ----------
function domainOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return ""; }
}
function timeShort(t) {
  return new Date(t).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}
function openPage(id) {
  const n = state.byId.get(id);
  if (n) chrome.tabs.create({ url: n.url });
}

// ---------- thumbnails: lazy, object URLs revoked when off-screen ----------
const thumbUrls = new Map(); // nodeId -> object URL
let io = null;

function unloadThumb(id, img) {
  const u = thumbUrls.get(id);
  if (u) { URL.revokeObjectURL(u); thumbUrls.delete(id); }
  img.removeAttribute("src");
}
async function loadThumb(id, img) {
  if (thumbUrls.has(id)) return;
  const blob = await getShot(id);
  if (!blob || !img.isConnected || img.dataset.vis !== "1" || thumbUrls.has(id)) return;
  const u = URL.createObjectURL(blob);
  thumbUrls.set(id, u);
  img.src = u;
}
function resetThumbs() {
  if (io) io.disconnect();
  for (const u of thumbUrls.values()) URL.revokeObjectURL(u);
  thumbUrls.clear();
  io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      const img = e.target;
      const id = img.dataset.id;
      if (e.isIntersecting) { img.dataset.vis = "1"; if (img.dataset.shot === "1") loadThumb(id, img); }
      else { img.dataset.vis = "0"; unloadThumb(id, img); }
    }
  }, { root: $("viewport"), rootMargin: "300px" });
}

// ---------- tree rendering ----------
function renderTree() {
  const L = state.layout;
  resetThumbs();
  const cards = $("cards");
  const edges = $("edges");
  cards.textContent = "";
  edges.textContent = "";
  $("empty").hidden = L.items.length > 0;
  const note = $("limitNote");
  note.hidden = state.total <= MAX_NODES;
  note.textContent = `Showing the latest ${MAX_NODES} of ${state.total} pages`;

  edges.setAttribute("width", L.width);
  edges.setAttribute("height", L.height);
  const pos = new Map(L.items.map((i) => [i.node.id, i]));
  state.pos = pos;
  for (const e of L.edges) {
    const a = pos.get(e.from), b = pos.get(e.to);
    if (!a || !b) continue;
    const x1 = a.x + L.cardW, y1 = a.y + L.cardH / 2, x2 = b.x, y2 = b.y + L.cardH / 2;
    const dx = Math.max(30, (x2 - x1) / 2);
    const p = document.createElementNS(SVG_NS, "path");
    p.setAttribute("d", `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`);
    p.setAttribute("class", "edge");
    p.dataset.from = e.from;
    p.dataset.to = e.to;
    edges.append(p);
  }

  const frag = document.createDocumentFragment();
  for (const it of L.items) {
    const n = it.node;
    const card = document.createElement("div");
    card.className = "card";
    card.dataset.id = n.id;
    card.style.cssText = `left:${it.x}px;top:${it.y}px;width:${L.cardW}px;height:${L.cardH}px`;
    const img = document.createElement("img");
    img.className = "thumb";
    img.alt = "";
    img.draggable = false;
    img.dataset.id = n.id;
    img.dataset.shot = n.hasShot ? "1" : "0";
    const title = document.createElement("div");
    title.className = "title";
    title.textContent = n.title || n.url;
    title.title = n.title || n.url;
    const meta = document.createElement("div");
    meta.className = "meta";
    const dom = document.createElement("span");
    dom.className = "dom";
    dom.textContent = domainOf(n.url);
    meta.append(timeShort(n.time) + " · ", dom);
    if (n.sample || n.imported) {
      const b = document.createElement("span");
      b.className = "badge" + (n.sample ? " sample" : "");
      b.textContent = n.sample ? "SAMPLE" : "IMPORTED";
      card.append(b);
    }
    if (state.found.has(n.id)) card.classList.add("found");
    card.append(img, title, meta);
    frag.append(card);
    io.observe(img);
  }
  cards.append(frag);
  markSelected();
  markCompare();
}

function markSelected() {
  for (const c of document.querySelectorAll(".card.selected, #list li.selected")) c.classList.remove("selected");
  for (const e of document.querySelectorAll(".edge.hot")) e.classList.remove("hot");
  if (!state.selectedId) return;
  const sel = `[data-id="${CSS.escape(state.selectedId)}"]`;
  document.querySelector(`.card${sel}, #list li${sel}`)?.classList.add("selected");
  document.querySelector(`#list li${sel}`)?.classList.add("selected");
  for (const e of document.querySelectorAll(".edge")) {
    if (e.dataset.to === state.selectedId || e.dataset.from === state.selectedId) e.classList.add("hot");
  }
}
function markCompare() { if (compare) compare.refresh(); }

// ---------- list view (plain fallback, text only) ----------
function renderList() {
  const ul = $("list");
  ul.textContent = "";
  for (const n of [...state.nodes].reverse()) {
    const li = document.createElement("li");
    li.dataset.id = n.id;
    const t = document.createElement("div");
    t.className = "t";
    t.textContent = (n.sample ? "[SAMPLE] " : n.imported ? "[IMPORTED] " : "") + (n.title || n.url);
    const s = document.createElement("div");
    s.className = "s";
    s.textContent = `${new Date(n.time).toLocaleString()} · ${domainOf(n.url)}`;
    li.append(t, s);
    ul.append(li);
  }
  markSelected();
  markCompare();
}

// ---------- detail panel ----------
let detailUrl = null;
async function showDetail() {
  const n = state.byId.get(state.selectedId);
  $("detailEmpty").hidden = !!n;
  $("detailBody").hidden = !n;
  if (detailUrl) { URL.revokeObjectURL(detailUrl); detailUrl = null; }
  const img = $("detailShot");
  img.hidden = true;
  img.removeAttribute("src");
  if (!n) return;
  $("dTitle").textContent = n.title || n.url;
  $("dUrl").textContent = n.url;
  $("dSource").textContent = n.sample ? "SAMPLE (invented demo page)" : n.imported ? "Imported from Chrome history (title and URL only)" : "Recorded while browsing";
  $("dTime").textContent = new Date(n.time).toLocaleString();
  const parent = n.parentId && state.byId.get(n.parentId);
  $("dParent").textContent = n.parentId ? (parent ? parent.title || parent.url : "(older page, not shown)") : "none";
  $("dSnippet").textContent = n.snippet || "(no text captured)";
  $("dShot").textContent = "shot: " + (n.shotStatus || "no status (recorded before diagnostics)");
  if (n.hasShot) {
    const blob = await getShot(n.id);
    if (blob && state.selectedId === n.id) {
      detailUrl = URL.createObjectURL(blob);
      img.src = detailUrl;
      img.hidden = false;
    }
  }
}

function select(id) {
  state.selectedId = id;
  markSelected();
  showDetail();
}

// ---------- pan / zoom ----------
const MIN_S = 0.05, MAX_S = 2.5;
function applyTransform(smooth = false) {
  const w = $("world");
  w.classList.toggle("smooth", smooth && !reduceMotion());
  w.style.transform = `translate(${state.tx}px,${state.ty}px) scale(${state.scale})`;
}
function zoomAt(factor, cx, cy) {
  const ns = Math.min(MAX_S, Math.max(MIN_S, state.scale * factor));
  const k = ns / state.scale;
  state.tx = cx - (cx - state.tx) * k;
  state.ty = cy - (cy - state.ty) * k;
  state.scale = ns;
  applyTransform();
}
function fit(smooth = true) {
  const L = state.layout;
  const vp = $("viewport").getBoundingClientRect();
  const f = fitView(L ? L.width : 0, L ? L.height : 0, vp.width, vp.height, { minScale: 0.25, maxScale: MAX_S });
  state.scale = f.scale; state.tx = f.tx; state.ty = f.ty;
  applyTransform(smooth);
}

// Centre a card in the viewport (zooming in a little if the view is tiny).
function centerOn(id) {
  const it = state.pos.get(id);
  if (!it || !state.layout) return false;
  const vp = $("viewport").getBoundingClientRect();
  state.scale = Math.max(state.scale, 0.6);
  state.tx = vp.width / 2 - (it.x + state.layout.cardW / 2) * state.scale;
  state.ty = vp.height / 2 - (it.y + state.layout.cardH / 2) * state.scale;
  applyTransform(true);
  return true;
}

function setFound(ids) {
  state.found = ids;
  for (const c of document.querySelectorAll(".card")) c.classList.toggle("found", ids.has(c.dataset.id));
}

function initViewport() {
  const vp = $("viewport");
  let drag = null;
  let moved = false;
  vp.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    drag = { x: e.clientX, y: e.clientY, tx: state.tx, ty: state.ty };
    moved = false;
  });
  window.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!moved && Math.hypot(dx, dy) > 4) { moved = true; vp.classList.add("dragging"); }
    if (moved) { state.tx = drag.tx + dx; state.ty = drag.ty + dy; applyTransform(); }
  });
  window.addEventListener("pointerup", () => {
    drag = null;
    vp.classList.remove("dragging");
    setTimeout(() => { moved = false; }, 0);
  });
  vp.addEventListener("wheel", (e) => {
    e.preventDefault();
    const r = vp.getBoundingClientRect();
    zoomAt(Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top);
  }, { passive: false });
  vp.addEventListener("click", (e) => {
    if (moved) return;
    const card = e.target.closest(".card");
    if (card && compare && compare.onPick(card.dataset.id, e)) return;
    if (card) select(card.dataset.id);
  });
  vp.addEventListener("dblclick", (e) => {
    const card = e.target.closest(".card");
    if (card) openPage(card.dataset.id);
  });
  const center = () => { const r = vp.getBoundingClientRect(); return [r.width / 2, r.height / 2]; };
  $("zoomIn").addEventListener("click", () => zoomAt(1.25, ...center()));
  $("zoomOut").addEventListener("click", () => zoomAt(0.8, ...center()));
  $("fit").addEventListener("click", () => fit(true));

  $("list").addEventListener("click", (e) => {
    const li = e.target.closest("li");
    if (!li) return;
    if (compare && compare.onPick(li.dataset.id, e)) return;
    select(li.dataset.id);
  });
  $("list").addEventListener("dblclick", (e) => { const li = e.target.closest("li"); if (li) openPage(li.dataset.id); });
  $("openPage").addEventListener("click", () => openPage(state.selectedId));
  $("compareBtn").addEventListener("click", () => compare && compare.onButton(state.selectedId));
}

function setView(v) {
  state.view = v;
  $("treeView").hidden = v !== "tree";
  $("listView").hidden = v !== "list";
  $("treeTools").hidden = v !== "tree";
  $("viewTree").setAttribute("aria-pressed", String(v === "tree"));
  $("viewList").setAttribute("aria-pressed", String(v === "list"));
  if (v === "tree" && !state.fitted && state.layout) { fit(false); state.fitted = true; }
  if (v === "list") renderList();
}

// ---------- data load + auto-refresh (poll while visible; render only on change) ----------
async function refresh(force = false) {
  const all = await getAllNodes();
  const shown = limitNodes(all);
  const sig = signature(shown) + "/" + all.length;
  if (!force && sig === state.sig) return;
  state.sig = sig;
  state.total = all.length;
  state.nodes = shown;
  state.all = all;
  state.byId = new Map(all.map((n) => [n.id, n]));
  state.layout = layoutTree(shown);
  if (state.selectedId && !state.byId.has(state.selectedId)) state.selectedId = null;
  renderTree();
  if (state.view === "list") renderList();
  if (!state.fitted && state.view === "tree") { fit(false); state.fitted = true; }
  showDetail();
  if (search) search.kick();
}

let timer = null;
function startPolling() {
  stopPolling();
  timer = setInterval(() => { refresh().catch(console.warn); }, POLL_MS);
}
function stopPolling() { if (timer) { clearInterval(timer); timer = null; } }

let search = null;
let compare = null;

function initDataTools() {
  const msg = (t) => { $("dataMsg").textContent = t; };
  $("importHistory").addEventListener("click", async () => {
    try {
      const st = await getSettings();
      const items = await chrome.history.search({ text: "", startTime: Date.now() - 30 * 86400000, maxResults: 300 });
      const { nodes, skipped } = historyToNodes(items, await getAllNodes(), { excludeUser: st.excludeUser });
      await addNodesBulk(nodes);
      msg(`Imported ${nodes.length} pages (skipped ${skipped}: excluded, duplicate or outside 30 days).`);
      await refresh(true);
    } catch (e) { msg("Import failed: " + (e && e.message)); }
  });
  $("loadSample").addEventListener("click", async () => {
    const have = new Set((await getAllNodes()).map((n) => n.id));
    const fresh = generateSamples(Date.now()).filter((n) => !have.has(n.id));
    await addNodesBulk(fresh);
    msg(fresh.length ? `Loaded ${fresh.length} SAMPLE nodes (fake demo pages).` : "Sample data is already loaded.");
    await refresh(true);
  });
  $("removeSample").addEventListener("click", async () => {
    const n = await deleteSampleNodes();
    msg(`Removed ${n} sample nodes. Real and imported pages were not touched.`);
    await refresh(true);
  });
}

async function main() {
  await initSettings();
  initViewport();
  $("viewTree").addEventListener("click", () => setView("tree"));
  $("viewList").addEventListener("click", () => setView("list"));
  initDataTools();
  compare = initCompare({
    getById: () => state.byId,
    getShot,
    openUrl: (url) => chrome.tabs.create({ url }),
  });
  search = await initSearch({
    getAllNodes: () => state.all,
    setFound,
    onPick: (id) => { select(id); if (state.view !== "tree") return true; return centerOn(id); },
  });
  await refresh(true);
  setView("tree");
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stopPolling();
    else { refresh().catch(console.warn); startPolling(); }
  });
  if (!document.hidden) startPolling();
}
main();
