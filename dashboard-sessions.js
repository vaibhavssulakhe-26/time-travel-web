// Sessions UI: start/stop a named research or study session, the "looks like research" nudge, the session list and the storage panel.
// Loaded lazily by dashboard.js; a failure here only affects these controls. The logic lives in lib/tracking.js.
import { getAllSessions, putSession, getAllNodes, shotStats, getEmbeddingKeys } from "./lib/db.js";
import { getSettings, setSettings } from "./lib/settings.js";
import { startSession, stopSession, settingsOnStart, settingsOnStop, sessionRows, shouldNudge, endOfToday, suggestedName, storageBreakdown } from "./lib/tracking.js";
import { formatBytes } from "./lib/storage.js";

const $ = (id) => document.getElementById(id);
const fmtDay = (t) => new Date(t).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" });

export function initSessions({ getRaw, onFilter, onSessions }) {
  let sessions = [];
  let nudgeTerm = null;
  const msg = (t) => { const el = $("dataMsg"); if (el) el.textContent = t || ""; };

  async function reload() {
    sessions = await getAllSessions();
    const s = await getSettings();
    // pill and button
    const active = sessions.find((x) => x.active) || null;
    $("sessPill").hidden = !active;
    $("sessStart").hidden = !!active || !$("sessForm").hidden;
    if (active) $("sessPillName").textContent = `${active.name} (${active.type})`;
    $("trackMode").value = s.trackingMode;
    $("trackMode").disabled = !!active; // the mode is research during a session
    // the Session filter next to Source
    const sel = $("sessionSel"), cur = sel.value;
    sel.textContent = "";
    for (const [v, t] of [["all", "All"], ["none", "No session"], ...sessions.map((x) => [x.id, `${x.name} (${x.type})`])]) { const o = document.createElement("option"); o.value = v; o.textContent = t; sel.append(o); }
    sel.value = [...sel.options].some((o) => o.value === cur) ? cur : "all";
    onSessions && onSessions(sessions);
  }

  // ---- start / stop
  $("sessStart").addEventListener("click", () => { $("sessForm").hidden = false; $("sessStart").hidden = true; $("sessName").focus(); });
  $("sessCancel").addEventListener("click", () => { $("sessForm").hidden = true; $("sessStart").hidden = false; });
  async function start() {
    const r = startSession(sessions, { name: $("sessName").value, type: $("sessType").value });
    if (r.error) { $("sessName").setCustomValidity(r.error); $("sessName").reportValidity(); $("sessName").setCustomValidity(""); return; }
    await putSession(r.session);
    await setSettings(settingsOnStart(r.session)); // research mode while it runs
    $("sessName").value = ""; $("sessForm").hidden = true;
    await reload();
  }
  $("sessGo").addEventListener("click", () => start().catch((e) => msg("Could not start the session.")));
  $("sessName").addEventListener("keydown", (e) => { if (e.key === "Enter") start().catch(() => {}); else if (e.key === "Escape") $("sessCancel").click(); });
  $("sessStop").addEventListener("click", async () => {
    const r = stopSession(sessions);
    if (r.error) return;
    await putSession(r.session);
    await setSettings(settingsOnStop()); // back to light
    await reload();
  });
  $("sessionSel").addEventListener("change", () => onFilter($("sessionSel").value));
  $("trackMode").addEventListener("change", async () => { await setSettings({ trackingMode: $("trackMode").value }); });

  // ---- the nudge: only a suggestion. Yes opens the start form prefilled; nothing starts by itself.
  async function checkNudge() {
    const { nudgeDismissedUntil = 0 } = await chrome.storage.local.get("nudgeDismissedUntil");
    const s = await getSettings();
    const r = shouldNudge({ pages: getRaw(), now: Date.now(), activeSession: sessions.find((x) => x.active) || null, dismissedUntil: nudgeDismissedUntil });
    nudgeTerm = r.fire ? r.term : null;
    $("nudge").hidden = !r.fire || s.trackingMode === "off";
  }
  const dismiss = async (until) => { $("nudge").hidden = true; await chrome.storage.local.set({ nudgeDismissedUntil: until }); };
  $("nudgeYes").addEventListener("click", () => { $("nudge").hidden = true; $("sessForm").hidden = false; $("sessStart").hidden = true; $("sessName").value = suggestedName(nudgeTerm); $("sessName").focus(); });
  $("nudgeNo").addEventListener("click", () => dismiss(Date.now() + 30 * 60 * 1000));
  $("nudgeToday").addEventListener("click", () => dismiss(endOfToday()));

  // ---- the List view: sessions with name, type, date range and page count
  function renderList(container) {
    const rows = sessionRows(sessions, getRaw());
    container.textContent = "";
    container.hidden = rows.length === 0;
    for (const r of rows) {
      const row = document.createElement("div");
      row.className = "sessionRow"; row.tabIndex = 0; row.setAttribute("role", "button");
      const n = document.createElement("span"); n.className = "sn"; n.textContent = r.name;
      const m = document.createElement("span"); m.className = "sm"; m.textContent = `${r.type} · ${fmtDay(r.startedAt)}${r.endedAt ? " to " + fmtDay(r.endedAt) : r.active ? " (active)" : ""} · ${r.count} page${r.count === 1 ? "" : "s"}`;
      row.append(n, m);
      const pick = () => { $("sessionSel").value = r.id; onFilter(r.id); };
      row.addEventListener("click", pick); row.addEventListener("keydown", (e) => { if (e.key === "Enter") pick(); });
      container.append(row);
    }
  }

  // ---- storage panel
  $("trackBox").addEventListener("toggle", async () => {
    if (!$("trackBox").open) return;
    try {
      const nodes = await getAllNodes(), shots = await shotStats(), vecs = await getEmbeddingKeys();
      const b = storageBreakdown({ nodes, shots, embeddingCount: vecs.size });
      $("storageText").textContent = [
        `Light pages: ${b.light.pages} (about ${formatBytes(b.light.bytes)})`,
        `Session pages: ${b.session.pages} (about ${formatBytes(b.session.bytes)})`,
        `Other research pages: ${b.research.pages} (about ${formatBytes(b.research.bytes)})`,
        `Screenshots: ${b.screenshots.count} (${formatBytes(b.screenshots.bytes)})`,
        `Search index: ${b.index.vectors} vectors (about ${formatBytes(b.index.bytes)})`,
      ].join("\n");
    } catch { $("storageText").textContent = "Could not read the storage sizes."; }
  });

  reload().catch(() => {});
  return { reload, checkNudge, renderList, getSessions: () => sessions };
}
