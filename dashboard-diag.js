// Settings drawer > Diagnostics: shows the last 50 events and copies them as text.
import { readEvents, clearEvents } from "./lib/diaglog.js";
import { formatDiagnostics } from "./lib/diag.js";

const $ = (id) => document.getElementById(id);

export function initDiag({ getCount }) {
  const text = async () => formatDiagnostics(await readEvents(), { version: chrome.runtime.getManifest().version, nodes: getCount() });
  const show = async () => { $("diagText").textContent = await text(); };
  $("diagBox").addEventListener("toggle", () => { if ($("diagBox").open) show(); });
  $("diagCopy").addEventListener("click", async () => {
    const t = await text();
    try { await navigator.clipboard.writeText(t); $("diagMsg").textContent = "Copied."; }
    catch {
      const r = document.createRange(); r.selectNodeContents($("diagText")); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
      $("diagMsg").textContent = "Copy was blocked; the text is selected, press Ctrl+C.";
    }
  });
  $("diagClear").addEventListener("click", async () => { await clearEvents(); await show(); $("diagMsg").textContent = "Log cleared."; });
}
