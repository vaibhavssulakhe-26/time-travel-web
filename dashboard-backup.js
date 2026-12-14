// Settings drawer: storage usage, screenshot cap status, export and import of a backup.
import { getAllNodes, shotStats, getAllShotRecords, putShotsBulk, addNodesBulk, pruneShots, getAllSessions, putSessionsBulk } from "./lib/db.js";
import { buildBackup, parseBackup, mergeNodes, mergeExclude, mergeSessions, MAX_FILE_BYTES } from "./lib/backup.js";
import { usageText, nodeWarning, SHOT_CAP_BYTES } from "./lib/storage.js";

const $ = (id) => document.getElementById(id);

const blobToDataUrl = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result));
  r.onerror = () => reject(r.error);
  r.readAsDataURL(blob);
});
const dataUrlToBlob = async (u) => (await fetch(u)).blob();

export function initBackup({ refresh, report }) {
  const msg = (t) => { $("backupMsg").textContent = t; };

  async function showUsage() {
    try {
      const nodes = (await getAllNodes()).length;
      const shots = await shotStats();
      const shotBytes = shots.reduce((a, s) => a + s.size, 0);
      let est = {};
      try { est = (await navigator.storage.estimate()) || {}; } catch {}
      $("usageLine").textContent = usageText({ nodes, shots: shots.length, shotBytes, quota: est.quota, usage: est.usage });
      const w = nodeWarning(nodes);
      $("nodeWarn").hidden = !w;
      $("nodeWarn").textContent = w;
      if (shotBytes > SHOT_CAP_BYTES) {
        const n = await pruneShots();
        if (n) $("usageLine").textContent += ` · pruned ${n} oldest screenshots`;
      }
    } catch (e) { $("usageLine").textContent = "Could not read storage usage: " + (e && e.message); }
  }
  $("storageBox").addEventListener("toggle", () => { if ($("storageBox").open) showUsage(); });
  $("gear").addEventListener("click", () => { if ($("storageBox").open) setTimeout(showUsage, 0); });

  $("exportBtn").addEventListener("click", async () => {
    msg("Preparing backup…");
    try {
      const nodes = await getAllNodes();
      const withShots = $("exportShots").checked;
      let shots = null;
      if (withShots) {
        const have = new Set(nodes.map((n) => n.id));
        shots = [];
        for (const r of await getAllShotRecords()) if (have.has(r.nodeId) && r.blob) shots.push({ nodeId: r.nodeId, dataUrl: await blobToDataUrl(r.blob) });
      }
      const st = await chrome.storage.local.get(["paused", "excludeUser", "effects", "stripLayout", "embedProvider", "embedBaseUrl", "embedModel"]);
      const body = JSON.stringify(buildBackup({ nodes, settings: st, shots, sessions: await getAllSessions() }));
      const a = document.createElement("a");
      const url = URL.createObjectURL(new Blob([body], { type: "application/json" }));
      a.href = url;
      a.download = `time-travel-web-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      msg(`Exported ${nodes.length} pages${withShots ? ` and ${shots.length} screenshots` : " (no screenshots)"}. The API key is never included.`);
    } catch (e) { msg("Export failed: " + (e && e.message)); report && report("export failed"); }
  });

  $("importBtn").addEventListener("click", () => $("importFile").click());
  $("importFile").addEventListener("change", async () => {
    const f = $("importFile").files && $("importFile").files[0];
    $("importFile").value = "";
    if (!f) return;
    if (f.size > MAX_FILE_BYTES) return msg("Import rejected: the file is too large.");
    try {
      const p = parseBackup(await f.text());
      if (!p.ok) return msg("Import rejected: " + p.error);
      const existing = await getAllNodes();
      const shotIds = new Set(p.shots.map((s) => s.nodeId));
      const { add, present } = mergeNodes(existing, p.nodes, shotIds);
      const addIds = new Set(add.map((n) => n.id));
      await addNodesBulk(add);
      await putSessionsBulk(mergeSessions(await getAllSessions(), p.sessions)); // sessions of the backup that you do not have yet
      const items = [];
      for (const s of p.shots) if (addIds.has(s.nodeId)) items.push({ nodeId: s.nodeId, time: add.find((n) => n.id === s.nodeId).time, blob: await dataUrlToBlob(s.dataUrl) });
      await putShotsBulk(items);
      const cur = await chrome.storage.local.get({ excludeUser: [] });
      const patch = { ...p.settings };
      if (patch.excludeUser) patch.excludeUser = mergeExclude(cur.excludeUser, patch.excludeUser);
      if (Object.keys(patch).length) await chrome.storage.local.set(patch);
      msg(`Imported ${add.length} new pages (${present} already present, ${p.skipped} invalid skipped, ${items.length} screenshots). AI provider settings and keys are never imported. Reload the page to apply imported theme/layout.`);
      await refresh(true);
      showUsage();
    } catch (e) { msg("Import failed: " + (e && e.message)); report && report("import failed"); }
  });
  return { showUsage };
}
