import { reportError } from "./dashboard-errors.js";
import { getAllNodes, getShot, addNodesBulk, deleteSampleNodes, applyDelete, countData, clearAllData } from "./lib/db.js";
import { planDelete, countsText } from "./lib/delete.js";
import { parentConfidenceOf } from "./lib/parent.js";
import { normalizeLayout } from "./lib/layout.js";
import { initScrubber } from "./dashboard-scrubber.js";
import { initRail } from "./dashboard-rail.js";
import { initHover } from "./dashboard-hover.js";
import { tileSpec, tileGradient } from "./lib/tile.js";
import { sheetMaxHeight } from "./lib/sheet.js";
import { flowNoteVisible } from "./lib/flow.js";
import { getSettings, setSettings } from "./lib/settings.js";
import { normalizeUserEntries } from "./lib/exclude.js";
import { zoomAbout, fitToBounds, fitRect, wheelFactor, stepFactor, stripZoomText, MIN_ZOOM, MAX_ZOOM } from "./lib/zoom.js";
import { signature, MAX_NODES } from "./lib/tree.js";
import { viewRect } from "./lib/treelayout.js";
import { layoutBubbles, layoutOpen, visibleCircles, visibleItems, placeLabels, labelLines, bubbleToOpen } from "./lib/bubbles.js";
import { windowAround } from "./lib/span.js";
import { initOverview } from "./dashboard-overview.js";
import { createFlyer, flightDuration, viewAt, dipFor, pulseAt } from "./lib/flyto.js";
import { filterBySession } from "./lib/tracking.js";
import { runMigration } from "./lib/migrate.js";
import { historyToNodes } from "./lib/importer.js";
import { generateYearSamples } from "./lib/sample.js";
import { initSearch } from "./dashboard-search.js";
import { initCompare } from "./dashboard-compare.js";
import { initStrip } from "./dashboard-strip.js";
import { initCursor } from "./dashboard-cursor.js";
import { initBackup } from "./dashboard-backup.js";
import { initDiag } from "./dashboard-diag.js";
import { initHealth } from "./dashboard-health.js";
import { normalizeView, pressedFor, listChipVisible, VIEW_BUTTONS, wantsThreeD } from "./lib/views.js";
import { initPurge } from "./dashboard-purge.js";
import { sourceFilter, sourceLabel, normalizeSource, maskAll, isMasked, realUrl } from "./lib/view.js";
import { enterDemo, exitDemo, sanitizeDemo, planSamples, newestId, NO_DEMO } from "./lib/demo.js";

const $ = (id) => document.getElementById(id);
const reduceMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const SVG_NS = "http://www.w3.org/2000/svg";
const POLL_MS = 3000;

const state = {
  ctx: { on: false, ids: null, title: "" }, anchor: null, // anchor: null = All time, newest pages in view; a time = the window around it
  nodes: [], all: [], pos: new Map(), found: new Set(), byId: new Map(), layout: null, sig: "", total: 0,
  raw: [], visible: [], rawById: new Map(), source: "all", hide: false, demo: NO_DEMO,
  selectedId: null, view: "strip", scale: 1, tx: 0, ty: 0, fitted: false,
  sessionFilter: "all", flat: false, glOK: null, threeD: false, pulse: null, // the Strip is a 3D Moebius ribbon unless WebGL fails (glOK false) or the user picks the flat view
};
try { state.flat = localStorage.getItem("ttw.flat") === "1"; } catch {}

// ---------- settings: recording toggle, exclude list (the dashboard is dark only) ----------
async function initSettings() {
  const s = await getSettings();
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
  const n = state.rawById.get(id); // the real address, even when "Hide my data" masks it on screen
  if (n) chrome.tabs.create({ url: n.url });
}
// Screenshots of masked ("Hide my data") nodes are never loaded.
async function shotFor(id) {
  const n = state.rawById.get(id);
  return n && isMasked(n, state.hide) ? null : getShot(id);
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
  const blob = await shotFor(id);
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

// Letter-and-hostname tile for a page without a screenshot (same look as the Strip).
function makeTile(url, mini = false) {
  const t = tileSpec(url);
  const d = document.createElement("div");
  d.className = "tile" + (mini ? " mini" : " thumb");
  d.style.background = tileGradient(t);
  d.setAttribute("aria-hidden", "true");
  const l = document.createElement("span"); l.className = "tl"; l.textContent = t.letter;
  const h = document.createElement("span"); h.className = "th"; h.textContent = t.host;
  d.append(l, h);
  return d;
}

// ---------- the main Strip: a real 3D Moebius ribbon (WebGL). If WebGL or a shader fails, or the context is lost, the flat Strip (Flow) is used ----------
let mobius = null, mobiusP = null;
const navStrip = () => (state.threeD && mobius ? mobius : strip); // whichever Strip is showing
const fxOn = () => $("fxToggle").getAttribute("aria-pressed") === "true";
// The zoom percentage shown in the floating controls: 100% = the original view (3D: the default close-up; flat: the usual 60 pages).
function updateZoomHud() {
  const pct = state.threeD && mobius ? mobius.getZoomPercent() : strip ? strip.getZoomPercent() : 100;
  $("zmPct").textContent = pct + "%";
}
function syncTimeline() {
  const nv = navStrip();
  if (!strip || !nv) return;
  if (scrub) { scrub.setNodes(strip.getNodes()); scrub.setPos(nv.getPos()); }
  if (rail) { rail.setNodes(strip.getNodes()); rail.setFocus(nv.getPos()); }
}
function mobiusFailed(e) {
  mobiusP = null; mobius = null; state.glOK = false;
  $("stripNote").hidden = false;
  $("stripNote").textContent = "The 3D view is not available here" + (e && e.message ? ` (${String(e.message).slice(0, 110)})` : "") + ". Showing the flat Strip.";
  applyStripMode(); // the dashboard never goes blank: the flat Strip takes over
}
async function ensureMobius() {
  if (mobius) return mobius;
  if (!mobiusP) mobiusP = import("./dashboard-mobius3d.js").then((m) => m.initMobius3d({
    canvas: $("mobiusCanvas"), hud: $("mobiusHud"),
    getTheme: () => "dark",
    isEffects: fxOn,
    getMarks: () => ({ selected: state.selectedId, found: state.found }),
    getShot: (id) => shotFor(id),
    onSelect: (id) => { if (compare && compare.onPick(id)) return; select(id); },
    onOpen: openPage,
    onFail: mobiusFailed,
    onTravel: (pos) => { if (scrub) scrub.setPos(pos); if (rail) rail.setFocus(pos); },
    onZoomChange: () => updateZoomHud(),
  }));
  mobius = await mobiusP;
  state.glOK = true;
  return mobius;
}
// Which Strip is visible: 3D (default) or flat. Called whenever the view, the flat toggle or WebGL's state changes.
function applyStripMode() {
  const want3d = wantsThreeD({ view: state.view, flat: state.flat, glOK: state.glOK, hasStrip: !!strip });
  state.threeD = want3d;
  $("stripCanvas").hidden = want3d; $("mobiusCanvas").hidden = !want3d; $("mobiusHud").hidden = !want3d;
  const ft = $("flatToggle");
  ft.hidden = state.view !== "strip" || state.glOK === false;
  ft.textContent = want3d ? "Flat view" : "3D view";
  ft.setAttribute("aria-pressed", String(!want3d));
  updateZoomHud();
  ft.title = want3d ? "Switch to the flat Strip (Flow)" : "Switch to the 3D Möbius ribbon";
  if (want3d) {
    if (strip) strip.release();
    ensureMobius().then((a) => { if (!state.threeD) return; a.setNodes(strip.getNodes()); a.setActive(true); syncTimeline(); $("mobiusCanvas").focus({ preventScroll: true }); }).catch(mobiusFailed);
  } else {
    if (mobius) mobius.setActive(false);
    if (strip && state.view === "strip") strip.redraw();
  }
}

// ---------- search-to-node: fly from where you are to the page, then pulse it and open its details ----------
const flyer = createFlyer();
let flyRaf = 0;
const pulseNow = () => { if (!state.pulse) return null; const p = pulseAt(state.pulse.start, performance.now()); return p.on ? { id: state.pulse.id, phase: p.phase, strength: p.strength } : null; };
function pumpFlyer() {
  if (flyRaf) return;
  const step = () => {
    flyRaf = 0;
    const more = flyer.tick(performance.now());
    if (state.pulse && !pulseNow()) { state.pulse = null; document.querySelectorAll(".card.pulse").forEach((c) => c.classList.remove("pulse")); }
    if (state.pulse && strip && !state.threeD && state.view === "strip") strip.redraw();
    if (more || state.pulse) flyRaf = requestAnimationFrame(step);
  };
  flyRaf = requestAnimationFrame(step);
}
function startPulse(id) {
  state.pulse = { id, start: performance.now() };
  const card = document.querySelector(`.card[data-id="${CSS.escape(id)}"]`);
  if (card) card.classList.add("pulse");
  pumpFlyer();
}
async function flyToNode(id, opts = {}) {
  flyer.cancel(); if (mobius) mobius.cancelFlight();
  const node = state.byId.get(id);
  if (!node) return;
  const reduced = reduceMotion() || !fxOn();
  const arrive = () => { select(id); startPulse(id); };
  if (state.view === "list") { select(id); return; }
  // the page may be outside the range that is loaded: load that range first, then animate
  const loaded = state.view === "tree" ? !!(state.map && state.map.byNode.has(id)) : !!(strip && strip.has(id));
  if (!loaded) { state.anchor = node.time; await refresh(true); }
  if (state.view === "tree") {
    if (state.open) closeOpen();
    const cid = state.map && state.map.byNode.get(id), c = state.map && state.map.circles.find((x) => x.id === cid);
    if (!c) { select(id); return; }
    const vp = $("viewport").getBoundingClientRect();
    const to = fitRect({ x: c.cx - c.r, y: c.cy - c.r, w: 2 * c.r, h: 2 * c.r }, vp.width, vp.height, { pad: 60, minScale: 0.45, maxScale: 1.1 });
    const from = { scale: state.scale, cx: (vp.width / 2 - state.tx) / state.scale, cy: (vp.height / 2 - state.ty) / state.scale };
    const target = { scale: to.scale, cx: c.cx, cy: c.cy };
    const distPx = Math.hypot(target.cx - from.cx, target.cy - from.cy) * Math.min(from.scale, target.scale);
    const ms = flightDuration(distPx, { reduced, effects: fxOn(), scale: 600 }), dip = dipFor(distPx, Math.max(vp.width, vp.height));
    flyer.start({ from: 0, to: 1, ms,
      onFrame: (e) => { const v = viewAt(from, target, e, dip); state.scale = v.scale; state.tx = vp.width / 2 - v.cx * v.scale; state.ty = vp.height / 2 - v.cy * v.scale; applyTransform(false); },
      onDone: () => { openCluster(cid, { instant: true }); centerOn(id); arrive(); } }, performance.now());
    pumpFlyer();
    return;
  }
  const nv = navStrip();
  const idx = nv ? nv.getNodes().findIndex((n) => n.id === id) : -1;
  if (idx < 0) { select(id); return; }
  const dist = Math.abs(idx - nv.getPos());
  const ms = flightDuration(dist, { reduced, effects: fxOn(), scale: 8 });
  if (state.threeD && mobius) { mobius.flyTo(id, ms, arrive); return; }
  flyer.start({ from: strip.getPos(), to: idx, ms, onFrame: (v) => strip.goToPos(v), onDone: () => { strip.goToIndex(idx, true); arrive(); } }, performance.now());
  pumpFlyer();
}

// ---------- tree: a bubble map of sessions; open a bubble to see its pages ----------
// state.map = circle layout of all sessions (lib/bubbles.js). Map mode draws bubbles only. Opening a bubble (click, Enter, or zooming
// in on it) replaces the map with that session's pages as a left-to-right tree of cards; Back or Esc returns to the map.
// Only what is inside the viewport has DOM.
const treeDom = { key: null, bubbles: new Map(), cards: new Map(), edges: new Map() };
let treeSyncQueued = false;
function scheduleTreeSync() {
  if (treeSyncQueued) return;
  treeSyncQueued = true;
  requestAnimationFrame(() => { treeSyncQueued = false; try { syncTreeDom(); } catch (e) { reportError("tree", e); } });
}
function clearTreeDom() {
  for (const r of treeDom.cards.values()) { if (r.img) { io.unobserve(r.img); unloadThumb(r.img.dataset.id, r.img); } }
  treeDom.bubbles.clear(); treeDom.cards.clear(); treeDom.edges.clear(); treeDom.key = null;
  $("cards").textContent = ""; $("edges").textContent = ""; $("bubbles").textContent = "";
}
function makeCard(it, L) {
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
  card.append(n.hasShot ? img : makeTile(n.url), title, meta);
  if (n.hasShot) io.observe(img);
  return { card, img: n.hasShot ? img : null };
}
const bubbleName = (c) => `${c.date}, ${c.topDomain}, ${c.count} page${c.count === 1 ? "" : "s"}`;
function buildBubble(c) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "bubble";
  b.dataset.cluster = c.id;
  b.style.cssText = `left:${c.cx - c.r}px;top:${c.cy - c.r}px;width:${2 * c.r}px;height:${2 * c.r}px;background:${c.colors.fill};border-color:${c.colors.outline}`;
  b.title = bubbleName(c); // hover shows the full label and the count
  b.setAttribute("aria-label", `${bubbleName(c)}. Open this group`);
  const lab = document.createElement("span");
  lab.className = "bLabel";
  for (const cls of ["bDate", "bDom", "bCount"]) { const s = document.createElement("span"); s.className = cls; lab.append(s); }
  b.append(lab);
  return b;
}
function syncTreeDom() {
  const M = state.map;
  if (!M || $("treeView").hidden) return;
  const vp = $("viewport").getBoundingClientRect();
  if (!vp.width || !vp.height) return;
  $("world").style.setProperty("--inv", String(Math.min(8, 1 / state.scale))); // bubble text keeps a readable size on screen
  const open = state.open;
  const key = open ? "open:" + open.id : "map";
  if (key !== treeDom.key) { clearTreeDom(); treeDom.key = key; $("edges").setAttribute("width", (open ? open.layout : M).width); $("edges").setAttribute("height", (open ? open.layout : M).height); }
  $("treeBack").hidden = !open;
  $("treeLegend").hidden = !open;
  const view = viewRect(state, vp.width, vp.height);
  const margin = 240 / state.scale;
  if (!open) {
    const vis = visibleCircles(M.circles, view, margin);
    const want = new Set(vis.map((c) => c.id));
    for (const c of vis) if (!treeDom.bubbles.has(c.id)) { const b = buildBubble(c); $("bubbles").append(b); treeDom.bubbles.set(c.id, b); }
    for (const [id, b] of treeDom.bubbles) if (!want.has(id)) { b.remove(); treeDom.bubbles.delete(id); }
    // labels: inside when they fit, below when there is free room, otherwise only the hover title and the accessible name
    const scr = vis.map((c) => ({ id: c.id, x: (c.cx - view.x) * state.scale, y: (c.cy - view.y) * state.scale, rs: c.r * state.scale, lines: labelLines(c) }));
    const placed = placeLabels(scr, { w: vp.width, h: vp.height });
    for (const c of vis) {
      const b = treeDom.bubbles.get(c.id), p = placed.get(c.id);
      const sig = p.mode + "|" + p.lines.join("|");
      if (b._sig === sig) continue;
      b._sig = sig; b.dataset.label = p.mode;
      const spans = b.firstChild.children;
      for (let k = 0; k < 3; k++) spans[k].textContent = p.lines[k] || "";
    }
  } else {
    const L = open.layout;
    const vis = visibleItems(L.items, view, margin);
    const want = new Set(vis.map((x) => x.node.id));
    for (const it of vis) if (!treeDom.cards.has(it.node.id)) { const r = makeCard(it, L); $("cards").append(r.card); treeDom.cards.set(it.node.id, r); }
    for (const [id, r] of treeDom.cards) if (!want.has(id)) { if (r.img) { io.unobserve(r.img); unloadThumb(id, r.img); } r.card.remove(); treeDom.cards.delete(id); }
    for (const e of L.edges) {
      const k = e.from + ">" + e.to, a = open.pos.get(e.from), b = open.pos.get(e.to);
      const on = want.has(e.from) || want.has(e.to);
      if (on && !treeDom.edges.has(k) && a && b) {
        const x1 = a.x + L.cardW, y1 = a.y + L.cardH / 2, x2 = b.x, y2 = b.y + L.cardH / 2;
        const dx = Math.max(30, Math.abs(x2 - x1) / 2);
        const p = document.createElementNS(SVG_NS, "path");
        p.setAttribute("d", `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`);
        p.setAttribute("class", "edge" + (e.confirmed ? "" : " inferred")); // solid = confirmed, dashed = inferred
        p.dataset.from = e.from; p.dataset.to = e.to;
        $("edges").append(p); treeDom.edges.set(k, p);
      } else if (!on && treeDom.edges.has(k)) { treeDom.edges.get(k).remove(); treeDom.edges.delete(k); }
    }
  }
  markSelected(true); // the Strip is not redrawn on every pan frame
  markCompare();
}
// Open a bubble: the view first sits where the bubble was, then animates to fill the screen (no animation under reduced motion).
function openCluster(id, { instant = false } = {}) {
  const c = state.map && state.map.circles.find((x) => x.id === id);
  if (!c) return false;
  if (state.open && state.open.id === id) return true;
  const vp = $("viewport").getBoundingClientRect();
  const saved = state.open ? state.open.saved : { scale: state.scale, tx: state.tx, ty: state.ty };
  const layout = layoutOpen(c);
  const from = { sx: c.cx * state.scale + state.tx, sy: c.cy * state.scale + state.ty, rs: c.r * state.scale };
  const wasMap = !state.open;
  state.open = { id, circle: c, layout, pos: new Map(layout.items.map((i) => [i.node.id, i])), saved };
  state.fitOpen = fitToBounds(layout.width, layout.height, vp.width, vp.height, { pad: 30, maxScale: 1 });
  if (wasMap && !instant) {
    const s0 = Math.max(0.02, (2 * from.rs) / Math.max(layout.width, layout.height));
    state.scale = s0; state.tx = from.sx - (layout.width / 2) * s0; state.ty = from.sy - (layout.height / 2) * s0;
    applyTransform(false);
    $("world").getBoundingClientRect(); // make the start position count before the animation
  }
  const v = state.fitOpen;
  state.scale = v.scale; state.tx = v.tx; state.ty = v.ty;
  applyTransform(wasMap && !instant);
  $("treeBack").focus({ preventScroll: true });
  return true;
}
function closeOpen() {
  if (!state.open) return false;
  const { saved, circle } = state.open;
  const vp = $("viewport").getBoundingClientRect();
  state.open = null;
  const from = fitRect({ x: circle.cx - circle.r, y: circle.cy - circle.r, w: 2 * circle.r, h: 2 * circle.r }, vp.width, vp.height, { pad: 40, minScale: MIN_ZOOM, maxScale: MAX_ZOOM });
  state.scale = from.scale; state.tx = from.tx; state.ty = from.ty;
  applyTransform(false);
  $("world").getBoundingClientRect();
  state.scale = saved.scale; state.tx = saved.tx; state.ty = saved.ty;
  applyTransform(true);
  const b = treeDom.bubbles.get(circle.id); if (b) b.focus({ preventScroll: true }); else $("viewport").focus({ preventScroll: true });
  return true;
}
// Zooming in on a bubble opens it once it is big enough on screen.
function maybeOpenByZoom() {
  if (state.open || !state.map) return;
  const vp = $("viewport").getBoundingClientRect();
  if (!vp.width) return;
  const c = bubbleToOpen(state.map.circles, viewRect(state, vp.width, vp.height), state.scale, vp.width, vp.height);
  if (c) openCluster(c.id);
}
function renderTree() {
  const M = state.map;
  resetThumbs();
  clearTreeDom();
  $("empty").hidden = M.circles.length > 0;
  const note = $("limitNote");
  note.hidden = state.total <= MAX_NODES;
  note.textContent = `Showing the latest ${MAX_NODES} of ${state.total} pages`;
  if (state.open && !M.circles.some((c) => c.id === state.open.id)) state.open = null; // the opened session no longer exists
  if (state.open) { const c = M.circles.find((x) => x.id === state.open.id); const layout = layoutOpen(c); state.open = { ...state.open, circle: c, layout, pos: new Map(layout.items.map((i) => [i.node.id, i])) }; }
  scheduleTreeSync();
}

function markSelected(skipStrip = false) {
  for (const c of document.querySelectorAll(".card.selected, #list li.selected")) c.classList.remove("selected");
  for (const e of document.querySelectorAll(".edge.hot")) e.classList.remove("hot");
  if (!state.selectedId) return;
  const sel = `[data-id="${CSS.escape(state.selectedId)}"]`;
  document.querySelector(`.card${sel}, #list li${sel}`)?.classList.add("selected");
  document.querySelector(`#list li${sel}`)?.classList.add("selected");
  for (const e of document.querySelectorAll(".edge")) {
    if (e.dataset.to === state.selectedId || e.dataset.from === state.selectedId) e.classList.add("hot");
  }
  if (strip && !skipStrip) strip.redraw();
  if (mobius && !skipStrip && state.threeD) mobius.redraw();
}
function markCompare() { if (compare) compare.refresh(); }

// ---------- list view (plain fallback, text only) ----------
let sessionsApi = null;
function renderList() {
  if (sessionsApi) sessionsApi.renderList($("sessionList"));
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
    const txt = document.createElement("div");
    txt.className = "txt";
    txt.append(t, s);
    li.append(makeTile(n.url, true), txt);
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
  $("dParent").textContent = n.parentId ? (parent ? parent.title || parent.url : "(older page, not shown)") + ` (${parentConfidenceOf(n)})` : "none";
  $("dSnippet").textContent = n.snippet || "(no text captured)";
  $("dShot").textContent = "shot: " + (n.shotStatus || "no status (recorded before diagnostics)");
  if (n.hasShot) {
    const blob = await shotFor(n.id);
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
function applyTransform(smooth = false) {
  const w = $("world");
  w.classList.toggle("smooth", smooth && !reduceMotion());
  w.style.transform = `translate(${state.tx}px,${state.ty}px) scale(${state.scale})`;
  scheduleTreeSync(); // build or drop clusters for the new view
}
function zoomAt(factor, cx, cy) {
  const v = zoomAbout(state, factor, cx, cy);
  state.scale = v.scale; state.tx = v.tx; state.ty = v.ty;
  applyTransform();
  maybeOpenByZoom();
}
// Fit: the whole bubble map, or (when a bubble is open) all of its pages.
function fit(smooth = true) {
  const L = state.open ? state.open.layout : state.map;
  const vp = $("viewport").getBoundingClientRect();
  const f = fitToBounds(L ? L.width : 0, L ? L.height : 0, vp.width, vp.height, { pad: 30, maxScale: state.open ? 1 : 1.2 });
  state.scale = f.scale; state.tx = f.tx; state.ty = f.ty;
  applyTransform(smooth);
}

// Show a page: open its bubble if needed, then centre its card (zooming in a little if the view is tiny).
function centerOn(id) {
  const cid = state.map && state.map.byNode.get(id);
  if (!cid) return false;
  if (!state.open || state.open.id !== cid) { if (!openCluster(cid, { instant: true })) return false; }
  const it = state.open.pos.get(id);
  if (!it) return false;
  const vp = $("viewport").getBoundingClientRect();
  state.scale = Math.max(state.scale, 0.6);
  state.tx = vp.width / 2 - (it.x + state.open.layout.cardW / 2) * state.scale;
  state.ty = vp.height / 2 - (it.y + state.open.layout.cardH / 2) * state.scale;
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
    zoomAt(wheelFactor(e.deltaY, e.deltaMode, e.ctrlKey), e.clientX - r.left, e.clientY - r.top);
  }, { passive: false });
  $("treeBack").addEventListener("click", () => closeOpen());
  document.addEventListener("keydown", (e) => { // Esc leaves an opened bubble (unless a panel that Esc closes first is open)
    if (e.key !== "Escape" || !state.open || state.view !== "tree") return;
    if (!$("settingsDrawer").hidden || !$("assistPanel").hidden || !$("compare").hidden) return;
    closeOpen();
  });
  vp.addEventListener("click", (e) => {
    if (moved) return;
    const bub = e.target.closest(".bubble");
    if (bub) { openCluster(bub.dataset.cluster); return; }
    const card = e.target.closest(".card");
    if (card && compare && compare.onPick(card.dataset.id, e)) return;
    if (card) select(card.dataset.id);
  });
  vp.addEventListener("dblclick", (e) => {
    const card = e.target.closest(".card");
    if (card) openPage(card.dataset.id);
  });
  const center = () => { const r = vp.getBoundingClientRect(); return [r.width / 2, r.height / 2]; };
  const onStrip = () => state.view === "strip" && strip && !state.threeD;
  const onMobius = () => state.threeD && mobius;
  $("zoomIn").addEventListener("click", () => { if (onMobius()) mobius.zoomBy(stepFactor(1)); else if (onStrip()) strip.zoomBy(stepFactor(1)); else zoomAt(stepFactor(1), ...center()); });
  $("zoomOut").addEventListener("click", () => { if (onMobius()) mobius.zoomBy(stepFactor(-1)); else if (onStrip()) strip.zoomBy(stepFactor(-1)); else zoomAt(stepFactor(-1), ...center()); });
  $("fit").addEventListener("click", () => { if (onMobius()) mobius.resetView(); else if (onStrip()) strip.zoomMax(); else fit(true); }); // Strip: show as much of the ribbon as can be drawn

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
  document.documentElement.classList.toggle("noFx", !on); // Effects OFF also stops the decorative CSS animations
  $("fxToggle").setAttribute("aria-pressed", String(on));
  $("fxToggle").textContent = on ? "Effects: ON" : "Effects: OFF";
}
function setView(v, persist = true) {
  if (v === "strip" && !strip) v = "tree";
  state.view = v;
  if (persist) { try { localStorage.setItem("ttw.view", v); } catch {} }
  $("stripView").hidden = v !== "strip";
  $("treeView").hidden = v !== "tree";
  $("listView").hidden = v !== "list";
  $("treeTools").hidden = v === "list" || v === "strip"; // the Tree has its zoom buttons in the header; the Strip has floating ones on the stage
  $("fxToggle").hidden = v !== "strip";
  const pressed = pressedFor(v); // no icon is highlighted while the List view is open
  for (const b of VIEW_BUTTONS) $(b.id).setAttribute("aria-pressed", String(pressed[b.id]));
  $("listChip").hidden = !listChipVisible(v);
  if (v === "tree" && !state.fitted && state.map) { fit(false); state.fitted = true; }
  if (v === "tree") scheduleTreeSync();
  if (v === "list") renderList();
  if (strip && v !== "strip") strip.release();
  applyStripMode();
}
function savedView() {
  try { const v = localStorage.getItem("ttw.view"); return normalizeView(v); } catch { return "strip"; }
}

// ---------- data load + auto-refresh (poll while visible; render only on change) ----------
async function refresh(force = false) {
  const raw = await getAllNodes();
  const visible = filterBySession(sourceFilter(raw, state.source), state.sessionFilter); // Source and Session filters: apply to every view, the rail, counts, search and compare
  const all = maskAll(visible, state.hide); // "Hide my data": masked copies feed everything that is drawn
  const shown = windowAround(all, state.anchor, MAX_NODES); // a drawing window only: no data is dropped
  const sig = signature(shown) + "/" + state.anchor + "/" + all.length + "/" + state.source + "/" + state.sessionFilter + "/" + state.hide + "/" + raw.length;
  if (!force && sig === state.sig) return;
  state.sig = sig;
  state.raw = raw;
  state.visible = visible;
  state.rawById = new Map(visible.map((n) => [n.id, n]));
  state.total = all.length;
  state.nodes = shown;
  state.all = all;
  state.byId = new Map(all.map((n) => [n.id, n]));
  state.map = layoutBubbles(shown);
  state.pos = state.map.byNode; // node id -> its bubble (membership test for search)
  if (state.selectedId && !state.byId.has(state.selectedId)) state.selectedId = null;
  renderTree();
  updateStripData();
  if (overview) overview.update(state.all, state.anchor);
  $("welcome").hidden = raw.length > 0;
  showSourceChip();
  if (state.view === "list") renderList();
  if (!state.fitted && state.view === "tree") { fit(false); state.fitted = true; }
  showDetail();
  if (search) search.kick();
  if (sessionsApi) sessionsApi.checkNudge().catch(() => {}); // "Looks like research. Start a session?" (a suggestion only)
}

function updateStripData() {
  if (!strip) return;
  strip.setNodes(state.nodes, state.total, state.anchor);
  if (state.threeD && mobius) mobius.setNodes(strip.getNodes()); // the 3D ribbon shows exactly the pages the flat Strip would
  syncTimeline();
  updateFlowNote();
  const note = $("stripNote");
  note.hidden = !strip.capped();
  note.textContent = `Showing ${strip.count()} of ${state.total} pages${state.anchor === null ? " (the newest)" : ""}. Use the year overview or search for others (Tree view shows up to ${MAX_NODES}).`;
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
let overview = null;
// Jump to a time (a year/month click) or back to All time (null): move the drawing window, then land on the nearest page.
async function jumpToTime(t) {
  state.anchor = t;
  await refresh(true);
  if (!state.nodes.length) return;
  let best = state.nodes[state.nodes.length - 1];
  if (t !== null) for (const n of state.nodes) if (Math.abs(n.time - t) < Math.abs(best.time - t)) best = n;
  select(best.id);
  if (state.view === "strip" && navStrip()) navStrip().travelTo(best.id); else centerOn(best.id);
}
let hover = null;

function initCleanup() {
  const msg = (t) => { $("dataMsg").textContent = t; };
  $("deleteNode").addEventListener("click", async () => {
    const n = state.byId.get(state.selectedId);
    if (!n) return;
    const kids = state.raw.filter((x) => x.parentId === n.id).length;
    const ok = confirm(`Delete this page from your archive?\n\n${n.title || n.url}\n\nIts screenshot and search vector are removed too.${kids ? ` The ${kids} page${kids === 1 ? "" : "s"} that followed it will be attached to its parent.` : ""}\nThis cannot be undone.`);
    if (!ok) return;
    try {
      await applyDelete(planDelete(state.raw, n.id));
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
      const items = await chrome.history.search({ text: "", startTime: 0, maxResults: 5000 }); // all the history Chrome still has
      const { nodes, skipped } = historyToNodes(items, await getAllNodes(), { excludeUser: st.excludeUser, days: Infinity, max: 5000 });
      await addNodesBulk(nodes);
      msg(`Imported ${nodes.length} pages (skipped ${skipped}: excluded or duplicate).`);
      await refresh(true);
    } catch (e) { msg("Import failed: " + (e && e.message)); }
  };
  const doSample = async () => {
    const have = new Set((await getAllNodes()).map((n) => n.id));
    const fresh = generateYearSamples(Date.now()).filter((n) => !have.has(n.id));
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

// ---------- Source filter, Hide my data, demo mode ----------
function showSourceChip() {
  $("sourceSel").value = state.source;
  const c = $("sourceChip");
  const label = sourceLabel(state.source);
  c.hidden = !label; // an empty chip is never shown
  c.textContent = label ? `${label} (${state.visible.length || "none yet"})` : "";
  const on = state.hide;
  $("hideBtn").setAttribute("aria-pressed", String(on));
  $("hideBtn").textContent = "Hide my data: " + (on ? "ON" : "OFF");
  $("exitDemoTop").hidden = $("exitDemo").hidden = !state.demo.active;
  $("prepareDemo").textContent = state.demo.active ? "Prepare demo again" : "Prepare demo";
}

async function applyView() {
  $("searchResults").hidden = true; // results may list pages that are now filtered or masked
  setFound(new Set());
  state.sig = "";
  await refresh(true);
  setView(state.view, false);
}
const saveLocal = (o) => { try { chrome.storage.local.set(o); } catch {} };

function initViewControls() {
  $("sourceSel").addEventListener("change", () => { state.source = normalizeSource($("sourceSel").value); saveLocal({ source: state.source }); applyView().catch((e) => reportError("view", e)); });
  $("hideBtn").addEventListener("click", () => { state.hide = !state.hide; saveLocal({ hideMine: state.hide }); applyView().catch((e) => reportError("view", e)); });

  const prepare = async () => {
    const msg = (t) => { $("dataMsg").textContent = t; };
    try {
      const t = enterDemo(state.demo, { source: state.source, layout: "flow" });
      const plan = planSamples(await getAllNodes(), Date.now(), { years: true });
      await deleteSampleNodes(); // only nodes flagged sample; your own pages are never touched
      await addNodesBulk(plan.add);
      state.demo = t.demo;
      state.source = t.apply.source;
      saveLocal({ demo: state.demo, source: state.source });
      await applyView();
      const id = newestId(plan.add);
      if (id) { select(id); if (strip) strip.travelTo(id); }
      const dr = $("settingsDrawer");
      if (!dr.hidden) $("drawerClose").click();
      msg("Demo ready: fresh SAMPLE pages, Source = Sample, Layout = Flow. Your own pages are untouched.");
    } catch (e) { reportError("demo", e); }
  };
  const leave = async () => {
    try {
      const x = exitDemo(state.demo);
      state.demo = x.demo;
      saveLocal({ demo: NO_DEMO });
      if (x.apply) { state.source = x.apply.source; saveLocal({ source: state.source }); }
      await applyView();
    } catch (e) { reportError("demo", e); }
  };
  $("prepareDemo").addEventListener("click", prepare);
  $("welcomePrepare").addEventListener("click", prepare);
  $("exitDemo").addEventListener("click", leave);
  $("exitDemoTop").addEventListener("click", leave);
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

// ---------- AI Assistant (lazy: nothing from it is loaded until it is used; any failure stays inside its own panel)
let assistP = null;
function loadAssistant() {
  if (!assistP) {
    assistP = import("./dashboard-assistant.js").then((m) => m.initAssistant({
      getVisible: () => state.visible || [],
      getHide: () => state.hide,
      getSource: () => state.source,
      mask: (n) => (state.hide ? maskAll([n], true)[0] : n),
      onPick: (id) => { if (search) search.pick(id); },
      openNode: (id) => openPage(id),
      getSelectedId: () => state.selectedId,
      setContext: (t) => setContext(t),
    })).catch((e) => { assistP = null; throw e; });
  }
  return assistP;
}
// Run fn(assistant); a failure is written into `box` (or the panel) and nowhere else.
async function withAssistant(fn, box) {
  try { return await fn(await loadAssistant()); }
  catch (e) {
    const msg = "The assistant could not load: " + (e && e.message ? e.message : "unknown error") + ". The rest of the dashboard is unaffected.";
    const t = box || $("assistErr");
    t.hidden = false; t.textContent = msg;
  }
}
function setAssistOpen(on) {
  $("assistPanel").hidden = !on;
  $("assistBtn").setAttribute("aria-pressed", String(on));
  if (on) {
    $("assistErr").hidden = true;
    withAssistant((a) => a.show());
  } else if (assistP) assistP.then((a) => a.abort()).catch(() => {});
}
function initAssistantUi() {
  $("assistBtn").addEventListener("click", () => setAssistOpen($("assistPanel").hidden));
  $("assistClose").addEventListener("click", () => setAssistOpen(false));
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !$("assistPanel").hidden && $("compare").hidden) setAssistOpen(false);
  });
  $("sumBtn").addEventListener("click", () => { const id = state.selectedId; if (id) withAssistant((a) => a.summarize(id, $("sumBox")), $("sumBox")); });
  $("hcSum").addEventListener("click", () => { const id = hover && hover.current(); if (id) withAssistant((a) => a.summarize(id, $("hcSumBox")), $("hcSumBox")); });
  $("ctxBtn").addEventListener("click", async () => {
    if (state.ctx.on) { setContext(null); return; }
    const t = await withAssistant((a) => a.focusThread());
    if (t) setContext(t);
    else if (t === null) $("searchStatus").textContent = "No research thread yet (a thread needs at least 3 related pages).";
  });
  $("ctxChip").addEventListener("click", () => setContext(null));
}
function setContext(t) {
  state.ctx = t ? { on: true, ids: new Set(t.nodeIds), title: t.title } : { on: false, ids: null, title: "" };
  $("ctxBtn").textContent = "Context: " + (state.ctx.on ? "ON" : "OFF");
  $("ctxBtn").setAttribute("aria-pressed", String(state.ctx.on));
  $("ctxChip").hidden = !state.ctx.on;
  $("ctxChip").textContent = state.ctx.on ? `in context: ${state.ctx.title} \u2715` : "";
}
// Remember which pairs were compared (used by Gaps). Stored with the assistant data so deleting a page removes it.
function recordCompared(a, b) {
  import("./lib/aitext.js").then(async (T) => { const D = await import("./lib/db.js"); await D.putCached({ key: T.comparedKey(a, b), kind: "compared", nodeIds: [a, b], text: "" }); }).catch(() => {});
}

// The shell never scrolls. If focus() or scrollIntoView() still nudges the document, put it back at once.
document.addEventListener("visibilitychange", () => document.documentElement.classList.toggle("tabHidden", document.hidden)); // CSS animations pause while the tab is hidden
window.addEventListener("scroll", () => { if (window.scrollX || window.scrollY) window.scrollTo(0, 0); }, { passive: true });

async function main() {
  try { await runMigration(chrome.storage.local); } catch {} // dark only, Effects ON and Hide OFF once; then the user's choices are kept
  initAssistantUi();
  initSheet();
  initDrawer();
  initScrollHint();
  // What leaves your device: a plain table drawn from lib/privacy.js (tests compare it with the code).
  $("leaveBox").addEventListener("toggle", () => {
    if (!$("leaveBox").open || $("leaveBody").childElementCount) return;
    import("./lib/privacy.js").then((m) => m.renderLeave($("leaveBody"), document)).catch(() => { $("leaveBody").textContent = "Could not load this section."; });
  });
  // Sessions: Start research / Stop, the nudge, the Session filter, the session list and the storage panel (lazy).
  import("./dashboard-sessions.js").then((m) => { sessionsApi = m.initSessions({ getRaw: () => state.raw, onFilter: (f) => { state.sessionFilter = f; applyView().catch((e) => reportError("view", e)); }, onSessions: () => { if (state.view === "list") renderList(); } }); }).catch(() => {});
  // Plans and integrations (a static roadmap list; lazy, a failure only affects that section).
  $("plansBox").addEventListener("toggle", () => {
    if (!$("plansBox").open || $("plansBody").childElementCount) return;
    import("./lib/plans.js").then((m) => m.renderPlans($("plansBody"), document)).catch(() => { $("plansBody").textContent = "Could not load this section."; });
  });
  // Optional cloud sync + data retention panels: lazy, so a failure here only affects those panels.
  import("./dashboard-cloud.js").then((m) => m.initCloud({ getHide: () => state.hide })).catch(() => { const el = $("cloudStatus"); if (el) el.textContent = "Cloud sync panel could not load."; });
  await initSettings();
  initViewport();
  $("viewStrip").addEventListener("click", () => setView("strip"));
  $("viewTree").addEventListener("click", () => setView("tree"));
  const zoomBy = (f) => { if (state.threeD && mobius) mobius.zoomBy(f); else if (strip) strip.zoomBy(f); };
  $("zmOut").addEventListener("click", () => zoomBy(stepFactor(-1)));
  $("zmIn").addEventListener("click", () => zoomBy(stepFactor(1)));
  $("zmReset").addEventListener("click", () => { if (state.threeD && mobius) mobius.resetView(); else if (strip) strip.zoomReset(); updateZoomHud(); });
  $("flatToggle").addEventListener("click", () => { state.flat = !state.flat; try { localStorage.setItem("ttw.flat", state.flat ? "1" : "0"); } catch {} applyStripMode(); });
  $("listChip").addEventListener("click", () => setView("strip"));
  $("openList").addEventListener("click", () => { setView("list"); if (!$("settingsDrawer").hidden) $("drawerClose").click(); });
  initDataTools();
  initCleanup();
  initBackup({ refresh, report: (m) => reportError("backup", m) });
  initDiag({ getCount: () => state.total });
  compare = initCompare({
    getById: () => state.byId,
    getShot: shotFor,
    openUrl: (url) => { const u = realUrl(url, state.rawById); if (u) chrome.tabs.create({ url: u }); },
    onChange: () => { if (strip) strip.redraw(); },
    onOpen: (a, b) => recordCompared(a, b),
    onAiCompare: (a, b, box) => withAssistant((x) => x.aiCompare(a, b, box), box),
  });
  let fxOn = true, layout = "flow";
  try {
    const st = await chrome.storage.local.get({ effects: true, stripLayout: "flow", source: "all", hideMine: false, demo: null });
    state.source = normalizeSource(st.source);
    state.hide = st.hideMine === true;
    state.demo = sanitizeDemo(st.demo);
    fxOn = st.effects !== false;
    layout = normalizeLayout(st.stripLayout);
    if (st.stripLayout !== layout) chrome.storage.local.set({ stripLayout: layout }); // a saved "line" becomes "flow"
  } catch {}
  showFx(fxOn);
  $("bcBack").addEventListener("click", () => { if (strip) strip.goToIndex(Number($("branchChip").dataset.fork), false); });
  initViewControls();
  initHealth();
  initPurge({ afterPurge: async (counts) => {
    state.selectedId = null;
    setFound(new Set());
    $("searchResults").hidden = true;
    await refresh(true); // all views, rail, scrubber, counts
    return counts;
  } });
  scrub = initScrubber({ goToIndex: (i, instant) => { const nv = navStrip(); if (nv) nv.goToIndex(i, instant); } });
  overview = initOverview({ onJump: (t) => jumpToTime(t).catch((e) => reportError("overview", e)) });
  rail = initRail({ goToIndex: (i, instant) => { const nv = navStrip(); if (nv) nv.goToIndex(i, instant); } });
  hover = initHover({ stage: document.querySelector(".stripStage"), getNode: (id) => state.byId.get(id), getShot: shotFor, openPage });
  $("fxToggle").addEventListener("click", () => {
    const next = $("fxToggle").getAttribute("aria-pressed") !== "true";
    showFx(next);
    $("fxNote").hidden = true;
    if (strip) strip.setEffects(next);
    if (mobius) mobius.redraw();
    try { chrome.storage.local.set({ effects: next }); } catch {}
  });
  try {
    strip = initStrip({
      canvas: $("stripCanvas"),
      getShot: shotFor,
      getTheme: () => "dark", // dark only
      getMarks: () => {
        const p = compare && compare.pair();
        return { selected: state.selectedId, a: p && p.a, b: p && p.b, pinned: compare && compare.isPinned(), found: state.found, pulse: pulseNow() };
      },
      onSelect: (id) => { if (compare && compare.onPick(id)) return; select(id); },
      onOpen: openPage,
      effects: fxOn,
      layout,
      onTravel: (pos) => { if (scrub) scrub.setPos(pos); if (rail) rail.setFocus(pos); },
      onBranch: showBranchChip,
      onHover: (info) => { if (!hover) return; if (info) hover.show(info.id, info.rect); else hover.hide(); },
      onZoom: (z, shown, total) => { updateZoomHud(); const t = stripZoomText(z, shown, total); $("zoomNote").textContent = t; $("zoomNote").hidden = !t; if (scrub) { scrub.setNodes(strip.getNodes()); scrub.setPos(strip.getPos()); } if (rail) { rail.setNodes(strip.getNodes()); rail.setFocus(strip.getPos()); } },
      onFail: () => { $("stripNote").hidden = false; $("stripNote").textContent = "Strip view is not available here; showing the Tree."; setView("tree", false); },
    });
  } catch (e) { console.warn("Strip init failed", e); strip = null; }
  initCursor({ isOverCard: (e) => !!(strip && state.view === "strip" && e.target === $("stripCanvas") && strip.hitTest(e.clientX, e.clientY)) });
  search = await initSearch({
    getAllNodes: () => state.visible, // real (unmasked) text so ranking is unchanged; results are masked when shown
    mask: (n) => (state.hide ? maskAll([n], true)[0] : n),
    getContext: () => state.ctx,
    clearContext: () => setContext(null), // Context is switched OFF after the search that used it
    getSource: () => state.source,
    widen: () => { setContext(null); if (state.source !== "all") { $("sourceSel").value = "all"; $("sourceSel").dispatchEvent(new Event("change")); } }, // "Search all domains"
    setFound,
    onPick: (id, opts = {}) => { flyToNode(id, opts).catch((e) => reportError("search", e)); return true; }, // fly there, then pulse and open the details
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
