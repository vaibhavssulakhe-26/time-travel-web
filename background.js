// Service worker. No state lives in variables: tab bookkeeping is in
// chrome.storage.session, settings in chrome.storage.local, nodes in IndexedDB.
import { addNode, attachShot, getNode, updateNodeFields, pruneShots } from "./lib/db.js";
import { getSettings } from "./lib/settings.js";
import { isExcluded } from "./lib/exclude.js";
import { resolveParent, sameUrl, visitAction, refreshPatch } from "./lib/parent.js";
import { logEvent, errText } from "./lib/diaglog.js";
import { kickIndexer } from "./lib/indexer.js";
import { canCapture, markCapture } from "./lib/throttle.js";

const DASHBOARD = "dashboard.html";
const COLLECT_DELAY_MS = 1200; // let the page settle before reading/capturing
const PRE_CAPTURE_SETTLE_MS = 800; // extra wait so the page has painted (avoids blank shots)
const SHOT_WIDTH = 480;
const SHOT_QUALITY = 0.6;
const MIN_CAPTURE_GAP_MS = 700; // captureVisibleTab is limited to ~2 calls/sec

// ---- serialised work queue (a promise chain; losing it on SW death is harmless)
let queue = Promise.resolve();
function enqueue(fn) {
  queue = queue.then(fn).catch((e) => { console.warn("[ttw] task failed"); logEvent("error", errText(e)); });
  return queue;
}

// ---- per-tab bookkeeping in session storage
async function tabState() {
  const { tabLast = {}, tabOpener = {} } = await chrome.storage.session.get(["tabLast", "tabOpener"]);
  return { tabLast, tabOpener };
}

// ---- badge
async function refreshBadge() {
  const { paused } = await getSettings();
  await chrome.action.setBadgeText({ text: paused ? "OFF" : "" });
  await chrome.action.setBadgeBackgroundColor({ color: "#b3541e" });
}

// ---- screenshots
let lastCaptureAt = 0; // only a throttle hint; correctness doesn't depend on it
async function captureShot(tabId, expectedUrl, { late = false } = {}) {
  // Returns { blob, status }. status explains every outcome (shown on dashboard).
  // Settles, then re-checks the tab is still active and still on expectedUrl.
  const tag = `[ttw] capture tab ${tabId}`;
  await new Promise((r) => setTimeout(r, PRE_CAPTURE_SETTLE_MS));
  let tab;
  try {
    tab = await chrome.tabs.get(tabId);
  } catch {
    return { blob: null, status: "skipped: tab closed" };
  }
  if (!tab.active) {
    console.log(tag, "skipped: tab not active");
    return { blob: null, status: "skipped: tab not active" };
  }
  if (!sameUrl(tab.url, expectedUrl)) {
    console.log(tag, "skipped: tab navigated away");
    return { blob: null, status: "skipped: tab navigated away before capture" };
  }
  const { shotAt = {} } = await chrome.storage.session.get("shotAt");
  if (!canCapture(shotAt, tabId, Date.now())) {
    return { blob: null, status: "skipped: throttled (1 per 2 s per tab)" };
  }
  await chrome.storage.session.set({ shotAt: markCapture(shotAt, tabId, Date.now()) });
  const wait = lastCaptureAt + MIN_CAPTURE_GAP_MS - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastCaptureAt = Date.now();
  let step = "captureVisibleTab";
  try {
    console.log(tag, "attempt, window", tab.windowId);
    const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "jpeg", quality: 50 });
    step = "decode";
    const bmp = await createImageBitmap(await (await fetch(dataUrl)).blob());
    step = "downscale";
    const scale = Math.min(1, SHOT_WIDTH / bmp.width);
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const canvas = new OffscreenCanvas(w, h);
    canvas.getContext("2d").drawImage(bmp, 0, 0, w, h);
    bmp.close();
    step = "jpeg";
    const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: SHOT_QUALITY });
    console.log(tag, `captured ${w}x${h}, ${blob.size} bytes`);
    return { blob, status: `captured${late ? " (late)" : ""} (${w}x${h}, ${blob.size} B)` };
  } catch (e) {
    const msg = `error at ${step}: ${e && e.message ? e.message : e}`;
    console.error(tag, msg);
    return { blob: null, status: msg };
  }
}

// ---- one retry when a tab that was inactive at capture time becomes active.
// Pending retries live in chrome.storage.session (survive worker restarts).
async function setPending(tabId, entry) {
  const { pendingShots = {} } = await chrome.storage.session.get("pendingShots");
  if (entry) pendingShots[tabId] = entry;
  else delete pendingShots[tabId];
  await chrome.storage.session.set({ pendingShots });
}

async function retryShot(tabId) {
  const { pendingShots = {} } = await chrome.storage.session.get("pendingShots");
  const p = pendingShots[tabId];
  if (!p) return;
  await setPending(tabId, null); // only one retry, whatever the outcome
  const settings = await getSettings();
  if (settings.paused) return;
  const { blob, status } = await captureShot(tabId, p.url, { late: true });
  console.log("[ttw] late shot |", status);
  await attachShot(p.nodeId, blob, status); // updates the existing node; no new node
  if (blob) await maybePrune();
}

// Screenshot cap (300 MB): checked every 20th saved shot, oldest shots go first, nodes stay.
async function maybePrune() {
  const { shotCount = 0 } = await chrome.storage.session.get("shotCount");
  await chrome.storage.session.set({ shotCount: shotCount + 1 });
  if ((shotCount + 1) % 20 === 0) await pruneShots();
}

// ---- recording
async function recordTab(tabId) {
  const settings = await getSettings();
  if (settings.paused) return;

  let tab;
  try {
    tab = await chrome.tabs.get(tabId);
  } catch {
    return;
  }
  if (tab.incognito) return; // never record incognito
  if (!tab.url || isExcluded(tab.url, settings.excludeUser)) return;

  let page;
  try {
    page = await chrome.tabs.sendMessage(tabId, { type: "ttw-collect" });
  } catch {
    return; // no content script (page predates install, or restricted page)
  }
  if (!page || page.hasPassword) return;
  if (isExcluded(page.url, settings.excludeUser)) return;

  const { tabLast, tabOpener } = await tabState();
  const last = tabLast[tabId] || null; // { id, url, at, parentId }
  const act = visitAction(last, page.url, Date.now());
  if (act.kind === "update") {
    // Reload / SPA re-render of the same URL within 30 s: refresh, never add a node.
    const node = await getNode(act.nodeId);
    if (node) {
      const patch = refreshPatch(node, page);
      if (Object.keys(patch).length) await updateNodeFields(node.id, patch);
      tabLast[tabId] = { ...last, at: Date.now() };
      await chrome.storage.session.set({ tabLast });
      return;
    }
  }

  const { blob: shot, status: shotStatus } = await captureShot(tabId, page.url); // never throws
  if ((await getSettings()).paused) return; // Recording turned OFF while we waited
  const parentId = resolveParent({
    lastNodeId: act.kind === "new" ? act.lastNodeId : null,
    openerNodeId: tabOpener[tabId] || null,
  });
  const node = {
    id: crypto.randomUUID(),
    url: page.url,
    title: page.title || page.url,
    time: Date.now(),
    snippet: page.snippet || "",
    parentId,
    tabId,
    hasShot: !!shot,
    shotStatus,
    sample: false,
  };
  await addNode(node, shot);
  if (shot) await maybePrune();
  kickIndexer().catch(() => {}); // index the new page in the background (one at a time)
  console.log("[ttw] saved node | shot:", shotStatus);
  if (!shot) logEvent("capture", "saved without screenshot: " + shotStatus);
  if (/^skipped: (tab not active|throttled)/.test(shotStatus)) await setPending(tabId, { nodeId: node.id, url: node.url });

  const fresh = await tabState();
  fresh.tabLast[tabId] = { id: node.id, url: node.url, at: Date.now(), parentId };
  await chrome.storage.session.set({ tabLast: fresh.tabLast });
}

function scheduleRecord(tabId) {
  setTimeout(() => enqueue(() => recordTab(tabId)), COLLECT_DELAY_MS);
}

// ---- events
chrome.webNavigation.onCompleted.addListener((d) => {
  if (d.frameId === 0) scheduleRecord(d.tabId);
});
chrome.webNavigation.onHistoryStateUpdated.addListener((d) => {
  if (d.frameId === 0) scheduleRecord(d.tabId);
});

// New tab opened from a link: remember the source tab's latest node as parent.
chrome.webNavigation.onCreatedNavigationTarget.addListener((d) => {
  enqueue(async () => {
    const { tabLast, tabOpener } = await tabState();
    const src = tabLast[d.sourceTabId];
    if (src) {
      tabOpener[d.tabId] = src.id;
      await chrome.storage.session.set({ tabOpener });
    }
  });
});

// Title changed after load (SPA, late <title>): refresh the node of that tab.
chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (!info.title) return;
  enqueue(async () => {
    if ((await getSettings()).paused) return;
    const { tabLast } = await tabState();
    const last = tabLast[tabId];
    if (last && sameUrl(last.url, tab.url) && !tab.incognito) await updateNodeFields(last.id, { title: info.title });
  });
});

chrome.tabs.onActivated.addListener(({ tabId }) => {
  enqueue(() => retryShot(tabId));
});

chrome.tabs.onRemoved.addListener((tabId) => {
  enqueue(async () => {
    await setPending(tabId, null);
    const { tabLast, tabOpener } = await tabState();
    delete tabLast[tabId];
    delete tabOpener[tabId];
    await chrome.storage.session.set({ tabLast, tabOpener });
  });
});

// Toolbar icon opens (or focuses) the dashboard.
chrome.action.onClicked.addListener(async () => {
  const url = chrome.runtime.getURL(DASHBOARD);
  const existing = await chrome.tabs.query({ url });
  if (existing.length) {
    await chrome.tabs.update(existing[0].id, { active: true });
    await chrome.windows.update(existing[0].windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url });
  }
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.paused) refreshBadge();
  // provider/model changed, or recording resumed: (re)start the queue
  if (changes.embedProvider || changes.embedModel || changes.embedBaseUrl || (changes.paused && !changes.paused.newValue)) kickIndexer().catch(() => {});
});
chrome.runtime.onInstalled.addListener(refreshBadge);
chrome.runtime.onStartup.addListener(() => { refreshBadge(); kickIndexer().catch(() => {}); });

// Never fail silently: unexpected errors are written to the diagnostics log (no URLs, no keys).
self.addEventListener("unhandledrejection", (ev) => logEvent("rejection", errText(ev.reason)));
self.addEventListener("error", (ev) => logEvent("error", errText(ev.error || ev.message)));

// Health check ping from the dashboard (answers only to this extension's own pages).
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.type === "ttw-ping" && sender.id === chrome.runtime.id) sendResponse({ ok: true, at: Date.now() });
});
