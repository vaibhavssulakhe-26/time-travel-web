import { reportError } from "./dashboard-errors.js";
import { getAllNodes, getShot, addNodesBulk, deleteSampleNodes, applyDelete, countData, clearAllData } from "./lib/db.js";
import { planDelete, countsText } from "./lib/delete.js";
import { normalizeLayout } from "./lib/layout.js";
import { initScrubber } from "./dashboard-scrubber.js";
import { initRail } from "./dashboard-rail.js";
import { initHover } from "./dashboard-hover.js";
import { sheetMaxHeight } from "./lib/sheet.js";
import { flowNoteVisible } from "./lib/flow.js";
import { getSettings, setSettings } from "./lib/settings.js";
import { normalizeUserEntries } from "./lib/exclude.js";
import { limitNodes, layoutTree, signature, fitView, MAX_NODES } from "./lib/tree.js";
import { historyToNodes } from "./lib/importer.js";
import { generateSamples } from "./lib/sample.js";
import { initSearch } from "./dashboard-search.js";
import { initCompare } from "./dashboard-compare.js";
import { initStrip } from "./dashboard-strip.js";
import { initCursor } from "./dashboard-cursor.js";
import { initBackup } from "./dashboard-backup.js";
import { initDiag } from "./dashboard-diag.js";

const $ = (id) => document.getElementById(id);
const reduceMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const SVG_NS = "http://www.w3.org/2000/svg";
const POLL_MS = 3000;

const state = {
  nodes: [], all: [], pos: new Map(), found: new Set(), byId: new Map(), layout: null, sig: "", total: 0,
  selectedId: null, view: "strip", scale: 1, tx: 0, ty: 0, fitted: false,
};

// ---------- settings: recording toggle, exclude list, theme ----------
function applyTheme(theme) {
  const eff = theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  if (theme) document.documentElement.dataset.theme = theme;
  else delete document.documentElement.dataset.theme;
  $("theme").textContent = eff === "dark" ? "☀" : "☾"; // shows the theme you will switch to
  $("theme").title = eff === "dark" ? "Switch to light theme" : "Switch to dark theme";
  state.effTheme = eff;
  if (strip) strip.redraw();
}

async function initSettings() {
  const s = await getSettings();
  applyTheme(s.theme);
  $("theme").addEventListener("click", async () => {
    const next = state.effTheme === "dark" ? "light" : "dark";
    await setSettings({ theme: next });
    applyTheme(next);
  });

  const pause = $("pause"); // "Pause tracking" switch: on = paused (same stored setting; the toolbar badge follows it)
  const show = (paused) => { pause.setAttribute("aria-checked", String(!!paused)); };
  show(s.paused);
  pause.addEventListener("click", async () => {
    const paused = pause.getAttribute("aria-checked") !== "true";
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
  if (strip) strip.redraw();
}
function markCompare() { if (compare) compare.refresh(); }

// ---------- list view (plain fallback, text only) ----------
function renderList() {
  const ul = $("list");
  ul.textContent = "";
  const ln = $("listNote");
  ln.hidden = state.total <= MAX_NODES && state.nodes.length > 0;
  ln.textContent = state.nodes.length ? `Showing the latest ${MAX_NODES} of ${state.total} pages. Use search to find older ones.` : "No pages recorded yet.";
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

// Flow: "Branch from <title>" chip next to the focus card, with a button back to the fork node.
function showBranchChip(info) {
  const chip = $("branchChip");
  if (!info) { chip.hidden = true; return; }
  const t = info.forkTitle || "an earlier page";
  $("bcText").textContent = "Branch from " + (t.length > 38 ? t.slice(0, 37) + "…" : t);
  chip.dataset.fork = String(info.forkIndex);
  chip.hidden = false;
  const W = document.querySelector(".stripStage").clientWidth;
  chip.style.left = `${Math.max(8, Math.min(info.rect.x, W - chip.offsetWidth - 8))}px`;
  chip.style.top = `${Math.max(8, info.rect.y - chip.offsetHeight - 8)}px`;
}

// Flow without any branch in the loaded pages: a small hint at the top left (gone once a branch exists).
function updateFlowNote() {
  const f = strip && strip.getFlow();
  $("flowNote").hidden = !flowNoteVisible({ mode: strip ? strip.getLayout() : "", branchCount: f ? f.branches.length : 0, nodeCount: strip ? strip.count() : 0 });
}

function showFx(on) {
  $("fxToggle").setAttribute("aria-pressed", String(on));
  $("fxToggle").textContent = on ? "Effects: ON" : "Effects: OFF";
}
const VIEWS = ["strip", "tree", "list"];
function setView(v, persist = true) {
  if (v === "strip" && !strip) v = "tree";
  state.view = v;
  if (persist) { try { localStorage.setItem("ttw.view", v); } catch {} }
  $("stripView").hidden = v !== "strip";
  $("treeView").hidden = v !== "tree";
  $("listView").hidden = v !== "list";
  $("treeTools").hidden = v !== "tree";
  $("fxToggle").hidden = v !== "strip";
  $("layoutWrap").hidden = v !== "strip";
  $("viewStrip").setAttribute("aria-pressed", String(v === "strip"));
  $("viewTree").setAttribute("aria-pressed", String(v === "tree"));
  $("viewList").setAttribute("aria-pressed", String(v === "list"));
  if (v === "tree" && !state.fitted && state.layout) { fit(false); state.fitted = true; }
  if (v === "list") renderList();
  if (strip) { if (v === "strip") strip.redraw(); else strip.release(); }
}
function savedView() {
  try { const v = localStorage.getItem("ttw.view"); return VIEWS.includes(v) ? v : "strip"; } catch { return "strip"; }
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
  updateStripData();
  $("welcome").hidden = all.length > 0;
  if (state.view === "list") renderList();
  if (!state.fitted && state.view === "tree") { fit(false); state.fitted = true; }
  showDetail();
  if (search) search.kick();
}

function updateStripData() {
  if (!strip) return;
  strip.setNodes(state.nodes, state.total);
  if (scrub) { scrub.setNodes(strip.getNodes()); scrub.setPos(strip.getPos()); }
  if (rail) { rail.setNodes(strip.getNodes()); rail.setFocus(strip.getPos()); }
  updateFlowNote();
  const note = $("stripNote");
  note.hidden = !strip.capped();
  note.textContent = `Showing the newest ${strip.count()} of ${state.total} pages (Tree view shows up to ${MAX_NODES})`;
}

let timer = null;
function startPolling() {
  stopPolling();
  timer = setInterval(() => { refresh().catch(console.warn); }, POLL_MS);
}
function stopPolling() { if (timer) { clearInterval(timer); timer = null; } }

let search = null;
let compare = null;
let strip = null;
let scrub = null;
let rail = null;
let hover = null;

function initCleanup() {
  const msg = (t) => { $("dataMsg").textContent = t; };
  $("deleteNode").addEventListener("click", async () => {
    const n = state.byId.get(state.selectedId);
    if (!n) return;
    const kids = state.all.filter((x) => x.parentId === n.id).length;
    const ok = confirm(`Delete this page from your archive?\n\n${n.title || n.url}\n\nIts screenshot and search vector are removed too.${kids ? ` The ${kids} page${kids === 1 ? "" : "s"} that followed it will be attached to its parent.` : ""}\nThis cannot be undone.`);
    if (!ok) return;
    try {
      await applyDelete(planDelete(state.all, n.id));
      state.selectedId = null;
      setFound(new Set());
      $("searchResults").hidden = true; // results may list the deleted page
      await refresh(true); // also re-checks the search index
      msg("Deleted 1 page.");
    } catch (e) { msg("Delete failed: " + (e && e.message)); }
  });

  const box = $("clearAllBox"), input = $("clearAllInput"), go = $("clearAllGo");
  $("clearAllBtn").addEventListener("click", async () => {
    try { $("clearAllCounts").textContent = "This will delete " + countsText(await countData()) + "."; } catch (e) { $("clearAllCounts").textContent = "Could not count your data: " + (e && e.message); }
    input.value = ""; go.disabled = true; box.hidden = false; input.focus();
  });
  input.addEventListener("input", () => { go.disabled = input.value !== "DELETE"; });
  $("clearAllCancel").addEventListener("click", () => { box.hidden = true; input.value = ""; go.disabled = true; });
  go.addEventListener("click", async () => {
    if (input.value !== "DELETE") return;
    try {
      const c = await countData();
      await clearAllData();
      state.selectedId = null;
      setFound(new Set());
      $("searchResults").hidden = true;
      box.hidden = true; input.value = ""; go.disabled = true;
      await refresh(true);
      msg(`Deleted ${countsText(c)}.`);
    } catch (e) { msg("Clear failed: " + (e && e.message)); }
  });
}

function initDataTools() {
  const msg = (t) => { $("dataMsg").textContent = t; };
  const doImport = async () => {
    try {
      // "history" is an optional permission: asked for only when you press Import.
      if (!(await chrome.permissions.contains({ permissions: ["history"] })) && !(await chrome.permissions.request({ permissions: ["history"] }))) {
        msg("Import cancelled: Chrome history access was not granted. Nothing was read.");
        return;
      }
      const st = await getSettings();
      const items = await chrome.history.search({ text: "", startTime: Date.now() - 30 * 86400000, maxResults: 300 });
      const { nodes, skipped } = historyToNodes(items, await getAllNodes(), { excludeUser: st.excludeUser });
      await addNodesBulk(nodes);
      msg(`Imported ${nodes.length} pages (skipped ${skipped}: excluded, duplicate or outside 30 days).`);
      await refresh(true);
    } catch (e) { msg("Import failed: " + (e && e.message)); }
  };
  const doSample = async () => {
    const have = new Set((await getAllNodes()).map((n) => n.id));
    const fresh = generateSamples(Date.now()).filter((n) => !have.has(n.id));
    await addNodesBulk(fresh);
    msg(fresh.length ? `Loaded ${fresh.length} SAMPLE nodes (fake demo pages).` : "Sample data is already loaded.");
    await refresh(true);
  };
  $("importHistory").addEventListener("click", doImport);
  $("loadSample").addEventListener("click", doSample);
  $("welcomeImport").addEventListener("click", doImport);
  $("welcomeSample").addEventListener("click", doSample);
  $("removeSample").addEventListener("click", async () => {
    const n = await deleteSampleNodes();
    msg(`Removed ${n} sample nodes. Real and imported pages were not touched.`);
    await refresh(true);
  });
}

// First look: once per browser session, sweep from the oldest to the newest page (calm, any input skips it).
async function maybeIntro() {
  if (!strip || state.view !== "strip") return;
  let played = false;
  try { played = !!(await chrome.storage.session.get({ ttwIntroPlayed: false })).ttwIntroPlayed; } catch { try { played = sessionStorage.getItem("ttw.intro") === "1"; } catch {} }
  if (played) return;
  if (!strip.playIntro()) return; // too few pages, reduced motion, ...
  try { await chrome.storage.session.set({ ttwIntroPlayed: true }); } catch { try { sessionStorage.setItem("ttw.intro", "1"); } catch {} }
}

// Search results sheet: docked above the search bar, at most ~35% of the window; Esc or Close hides it.
// Settings drawer (privacy exclude list, demo data and cleanup, AI search settings) opened by the gear.
function initDrawer() {
  const drawer = $("settingsDrawer"), gear = $("gear");
  const open = (on) => {
    drawer.hidden = !on;
    gear.setAttribute("aria-expanded", String(on));
    if (on) $("drawerClose").focus(); else gear.focus();
  };
  gear.addEventListener("click", () => open(drawer.hidden));
  $("drawerClose").addEventListener("click", () => open(false));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !drawer.hidden) open(false); });
}

// "Scroll to travel through time" fades out after the first scroll in this session.
function initScrollHint() {
  const hint = $("scrollHint");
  let seen = false;
  try { seen = sessionStorage.getItem("ttw.scrolled") === "1"; } catch {}
  if (seen) hint.classList.add("gone");
  $("stripCanvas").addEventListener("wheel", () => {
    if (hint.classList.contains("gone")) return;
    hint.classList.add("gone");
    try { sessionStorage.setItem("ttw.scrolled", "1"); } catch {}
  }, { passive: true });
}

function initSheet() {
  const apply = () => $("searchSheet").style.setProperty("--sheet-max", sheetMaxHeight(window.innerHeight) + "px");
  apply();
  window.addEventListener("resize", apply);
  $("sheetClose").addEventListener("click", () => { $("searchResults").hidden = true; });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !$("searchResults").hidden) $("searchResults").hidden = true;
  });
}

async function main() {
  initSheet();
  initDrawer();
  initScrollHint();
  await initSettings();
  initViewport();
  $("viewStrip").addEventListener("click", () => setView("strip"));
  $("viewTree").addEventListener("click", () => setView("tree"));
  $("viewList").addEventListener("click", () => setView("list"));
  initDataTools();
  initCleanup();
  initBackup({ refresh, report: (m) => reportError("backup", m) });
  initDiag({ getCount: () => state.total });
  compare = initCompare({
    getById: () => state.byId,
    getShot,
    openUrl: (url) => chrome.tabs.create({ url }),
    onChange: () => { if (strip) strip.redraw(); },
  });
  let fxOn = true, layout = "flow";
  try {
    const st = await chrome.storage.local.get({ effects: true, stripLayout: "flow" });
    fxOn = st.effects !== false;
    layout = normalizeLayout(st.stripLayout);
  } catch {}
  showFx(fxOn);
  $("layoutSel").value = layout;
  $("bcBack").addEventListener("click", () => { if (strip) strip.goToIndex(Number($("branchChip").dataset.fork), false); });
  $("layoutSel").addEventListener("change", () => {
    const v = normalizeLayout($("layoutSel").value);
    if (strip) strip.setLayout(v);
    updateFlowNote();
    try { chrome.storage.local.set({ stripLayout: v }); } catch {}
  });
  scrub = initScrubber({ goToIndex: (i, instant) => { if (strip) strip.goToIndex(i, instant); } });
  rail = initRail({ goToIndex: (i, instant) => { if (strip) strip.goToIndex(i, instant); } });
  hover = initHover({ stage: document.querySelector(".stripStage"), getNode: (id) => state.byId.get(id), getShot, openPage });
  $("fxToggle").addEventListener("click", () => {
    const next = $("fxToggle").getAttribute("aria-pressed") !== "true";
    showFx(next);
    $("fxNote").hidden = true;
    if (strip) strip.setEffects(next);
    try { chrome.storage.local.set({ effects: next }); } catch {}
  });
  try {
    strip = initStrip({
      canvas: $("stripCanvas"),
      getShot,
      getTheme: () => state.effTheme,
      getMarks: () => {
        const p = compare && compare.pair();
        return { selected: state.selectedId, a: p && p.a, b: p && p.b, pinned: compare && compare.isPinned(), found: state.found };
      },
      onSelect: (id) => { if (compare && compare.onPick(id)) return; select(id); },
      onOpen: openPage,
      effects: fxOn,
      layout,
      onTravel: (pos) => { if (scrub) scrub.setPos(pos); if (rail) rail.setFocus(pos); },
      onBranch: showBranchChip,
      onHover: (info) => { if (!hover) return; if (info) hover.show(info.id, info.rect); else hover.hide(); },
      onEffectsOff: () => { showFx(false); try { chrome.storage.local.set({ effects: false }); } catch {} $("fxNote").hidden = false; $("fxNote").textContent = "Effects were turned off automatically because drawing was slow. Use the Effects button to turn them back on."; },
      onFail: () => { $("stripNote").hidden = false; $("stripNote").textContent = "Strip view is not available here; showing the Tree."; setView("tree", false); },
    });
  } catch (e) { console.warn("Strip init failed", e); strip = null; }
  initCursor({ isOverCard: (e) => !!(strip && state.view === "strip" && e.target === $("stripCanvas") && strip.hitTest(e.clientX, e.clientY)) });
  search = await initSearch({
    getAllNodes: () => state.all,
    setFound,
    onPick: (id) => {
      select(id);
      if (state.view === "list") return true;
      if (state.view === "strip") {
        if (strip && strip.travelTo(id)) return true;
        if (!state.pos.has(id)) return false;
        setView("tree", false); // older than the strip's 60: show it in the tree instead
      }
      return centerOn(id);
    },
  });
  setView(savedView(), false);
  await refresh(true);
  setView(state.view, false);
  maybeIntro().catch(console.warn);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stopPolling();
    else { refresh().catch(console.warn); startPolling(); }
  });
  if (!document.hidden) startPolling();
}
main().catch((e) => reportError("startup", e));
