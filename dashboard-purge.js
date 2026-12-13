// Settings drawer > "Delete pages recorded before...". Planning is pure (lib/purge.js).
// Never automatic: it runs only when you type DELETE and press the button.
import { getAllNodes, shotStats, getEmbeddingKeys, applyPurge } from "./lib/db.js";
import { defaultCutoff, toInputValue, parseLocalInput, planPurge, previewText, canConfirm } from "./lib/purge.js";
import { kickIndexer } from "./lib/indexer.js";
import { logEvent } from "./lib/diaglog.js";
import { toast, reportError } from "./dashboard-errors.js";

const $ = (id) => document.getElementById(id);

export function initPurge({ afterPurge }) {
  let plan = null;
  let busy = false;

  async function preview() {
    const cutoff = parseLocalInput($("purgeCutoff").value);
    if (cutoff === null) { plan = null; $("purgeInfo").textContent = "Enter a valid date and time."; sync(); return; }
    try {
      const [nodes, shots, vecs] = await Promise.all([getAllNodes(), shotStats(), getEmbeddingKeys()]);
      plan = planPurge(nodes, cutoff, { includeSample: $("purgeSample").checked, shotIds: new Set(shots.map((s) => s.nodeId)), vectorIds: new Set(vecs.keys()) });
      $("purgeInfo").textContent = previewText(plan.preview);
    } catch (e) { plan = null; $("purgeInfo").textContent = "Could not read your data: " + (e && e.message); }
    sync();
  }
  function sync() { $("purgeGo").disabled = busy || !canConfirm($("purgeConfirm").value, plan && plan.preview); }

  $("purgeCutoff").value = toInputValue(defaultCutoff());
  $("purgeBox").addEventListener("toggle", () => { if ($("purgeBox").open) preview(); });
  $("purgeCutoff").addEventListener("input", () => { $("purgeConfirm").value = ""; preview(); });
  $("purgeSample").addEventListener("change", () => { $("purgeConfirm").value = ""; preview(); });
  $("purgeConfirm").addEventListener("input", sync);
  $("purgeExport").addEventListener("click", () => { $("exportBtn").click(); $("purgeMsg").textContent = "Backup started; check your downloads before deleting."; });

  $("purgeGo").addEventListener("click", async () => {
    if (busy || !canConfirm($("purgeConfirm").value, plan && plan.preview)) return;
    busy = true; sync();
    try {
      // Re-plan right now from fresh data so the deleted set matches what was just shown.
      await preview();
      const fresh = plan;
      if (!fresh || !fresh.preview.pages) { $("purgeMsg").textContent = "Nothing to delete."; return; }
      const pv = fresh.preview;
      await applyPurge(fresh);
      await afterPurge(pv);
      kickIndexer().catch(() => {}); // refresh the index status for the smaller set
      logEvent("purge", `deleted ${pv.pages} pages, ${pv.screenshots} screenshots, ${pv.vectors} vectors`);
      const t = `Deleted ${pv.pages} page${pv.pages === 1 ? "" : "s"}, ${pv.screenshots} screenshot${pv.screenshots === 1 ? "" : "s"} and ${pv.vectors} vector${pv.vectors === 1 ? "" : "s"}. ${pv.remaining} remain.`;
      $("purgeMsg").textContent = t;
      toast(t);
      $("purgeConfirm").value = "";
      await preview();
    } catch (e) { reportError("purge", e); $("purgeMsg").textContent = "Delete failed; nothing was changed: " + (e && e.message); }
    finally { busy = false; sync(); }
  });
}
