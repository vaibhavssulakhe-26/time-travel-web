// Pure evaluation of the health check. The runtime (dashboard-health.js) gathers raw
// probe data; everything that decides PASS / FAIL / SKIP lives here so it can be tested.
// Every result: { id, name, status: "PASS"|"FAIL"|"SKIP", detail, hint }.
import { redact } from "./diag.js";

export const EXPECTED_PERMISSIONS = ["storage", "tabs", "webNavigation"];
export const EXPECTED_ORIGINS = ["http://*/*", "https://*/*"];
export const MIN_CHROME = 110;

const r = (id, name, status, detail = "", hint = "") => ({ id, name, status, detail: redact(detail), hint: redact(hint) });

export function evalPermissions(granted) {
  if (!granted) return r("perm", "Permissions", "FAIL", "Could not read permissions.", "Reload the extension on chrome.extensions.");
  const have = new Set(granted.permissions || []);
  const origins = new Set(granted.origins || []);
  const missing = [...EXPECTED_PERMISSIONS.filter((p) => !have.has(p)), ...EXPECTED_ORIGINS.filter((o) => !origins.has(o)).map((o) => o.startsWith("https") ? "access to https sites" : "access to http sites")];
  const extra = [...have].filter((p) => !EXPECTED_PERMISSIONS.includes(p) && p !== "history");
  if (missing.length) return r("perm", "Permissions", "FAIL", `Missing: ${missing.join(", ")}`, "Reload the extension from chrome://extensions; if it persists, remove and load it again.");
  return r("perm", "Permissions", "PASS", `All expected permissions granted${(granted.permissions || []).includes("history") ? " (history access also granted)" : ""}${extra.length ? `; unexpected extra: ${extra.join(", ")}` : ""}.`);
}

export function evalPing(res) {
  if (res && res.ok) return r("sw", "Service worker", "PASS", "Answered a ping.");
  return r("sw", "Service worker", "FAIL", res && res.error ? "No answer: " + res.error : "No answer.", "Reload the extension on chrome://extensions, then run the check again.");
}

export function evalIdb(p) {
  if (p && p.ok) return r("idb", "IndexedDB", "PASS", "Opened, wrote, read and deleted a temporary record.");
  return r("idb", "IndexedDB", "FAIL", `Failed at step "${(p && p.step) || "open"}"${p && p.error ? ": " + p.error : ""}.`, "Free disk space, or check that site data for this extension is not blocked, then reload the extension.");
}

export function evalStorage(p) {
  const bad = ["local", "session"].filter((k) => !(p && p[k] && p[k].ok));
  if (!bad.length) return r("storage", "chrome.storage", "PASS", "local and session read and write work.");
  return r("storage", "chrome.storage", "FAIL", `Not working: ${bad.join(", ")}.`, "Reload the extension; session storage needs Chrome 102 or newer.");
}

// res: { ok } | { error } | { noTab: true }
export function evalContentScript(res) {
  if (!res || res.noTab) return r("content", "Content script", "SKIP", "No normal web tab is open.", "Open an ordinary http(s) page in another tab and run the check again.");
  if (res.ok) return r("content", "Content script", "PASS", "Answered in the most recently used web tab.");
  return r("content", "Content script", "FAIL", "No answer in the most recently used web tab.", "Reload that tab (pages opened before the extension was installed or reloaded have no content script).");
}

// t: result of testConnection(): { ok, kind, message }
export function evalProvider(t, providerName = "provider") {
  if (!t) return r("provider", "AI provider", "SKIP", "Not tested.");
  if (t.ok) return r("provider", "AI provider", "PASS", `${providerName} reachable and model present${t.dims ? ` (vector size ${t.dims})` : ""}.`);
  return r("provider", "AI provider", "FAIL", t.message || "Not reachable.", "AI search is optional; keyword search still works. Fix the setup in AI search settings and use Test connection.");
}

// t: result of checkOllamaChat() or a cloud chat check: { ok, model, message }
export function evalChatModel(t) {
  if (!t) return r("chat", "Chat model", "SKIP", "Not tested.");
  if (t.ok) return r("chat", "Chat model", "PASS", t.message || `Chat model ${t.model || ""} reachable.`);
  return r("chat", "Chat model", "FAIL", t.message || "No chat model reachable.", "The AI Assistant is optional; search and every other feature still work. Run: ollama pull llama3.2:3b (and start Ollama with OLLAMA_ORIGINS=chrome-extension://* if blocked).");
}

// cloudOn: whether the optional cloud chat provider is switched on. t: result of checkCloudKey().
export function evalCloudChat(cloudOn, t) {
  if (!cloudOn) return r("cloudchat", "Cloud chat key", "SKIP", "Cloud chat is off (the default).");
  if (!t) return r("cloudchat", "Cloud chat key", "SKIP", "Not tested.");
  if (t.ok) return r("cloudchat", "Cloud chat key", "PASS", t.message || "The provider accepted the key.");
  return r("cloudchat", "Cloud chat key", "FAIL", t.message || "The key was not accepted.", "Check the base URL, model and key in the Assistant settings.");
}

export function evalScreenshotPermission(granted) {
  const origins = new Set((granted && granted.origins) || []);
  const ok = EXPECTED_ORIGINS.every((o) => origins.has(o)) || origins.has("<all_urls>");
  return ok
    ? r("shotperm", "Screenshot permission", "PASS", "Page access needed to capture the visible tab is granted.")
    : r("shotperm", "Screenshot permission", "FAIL", "Page access for http(s) sites is missing.", "Reload the extension and accept its site access.");
}

export function liveCaptureSkipped() {
  return r("shotlive", "Live screenshot", "SKIP", "Not tested here: a capture needs the page tab to be visible.", "Browse a normal page for a few seconds, then check that its node has a screenshot.");
}

// c: { nodes, vectorsForModel, vectorsTotal, usage, quota, version, chromeMajor, aiOn }
export function evalData(c) {
  const out = [];
  out.push(r("nodes", "Saved pages", "PASS", `${c.nodes} page${c.nodes === 1 ? "" : "s"}.`));
  if (c.vectorsTotal > c.nodes) out.push(r("vectors", "Search vectors", "FAIL", `${c.vectorsTotal} vectors for ${c.nodes} pages (orphans).`, "Harmless; pressing Clear all data or re-indexing removes them."));
  else if (!c.nodes) out.push(r("vectors", "Search vectors", "SKIP", "No pages yet."));
  else if (c.vectorsForModel >= c.nodes) out.push(r("vectors", "Search vectors", "PASS", `${c.vectorsForModel} of ${c.nodes} pages indexed for the current model.`));
  else out.push(r("vectors", "Search vectors", "SKIP", `${c.vectorsForModel} of ${c.nodes} pages indexed for the current model.`, c.aiOn === false ? "AI search is not set up; this is normal." : "Indexing continues while the dashboard or browser is awake; check the Indexing status."));
  out.push(c.usage == null
    ? r("estimate", "Storage estimate", "SKIP", "The browser gave no estimate.")
    : r("estimate", "Storage estimate", "PASS", `${fmt(c.usage)} used${c.quota ? " of " + fmt(c.quota) : ""}.`));
  out.push(r("version", "Versions", c.chromeMajor && c.chromeMajor < MIN_CHROME ? "FAIL" : "PASS", `Extension ${c.version || "?"}, Chrome ${c.chromeMajor || "?"}.`, c.chromeMajor && c.chromeMajor < MIN_CHROME ? `Chrome ${MIN_CHROME} or newer is required.` : ""));
  return out;
}

function fmt(n) {
  n = Number(n) || 0;
  return n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(2)} GB`;
}

export function summarize(results) {
  const c = { PASS: 0, FAIL: 0, SKIP: 0 };
  for (const x of results) c[x.status] = (c[x.status] || 0) + 1;
  return { ...c, text: `${c.PASS} passed, ${c.FAIL} failed, ${c.SKIP} skipped` };
}

export function formatReport(results, now = Date.now()) {
  const lines = ["Time-Travel Web health report", `generated: ${new Date(now).toISOString()}`, "(no URLs, page text or keys are included)", ""];
  for (const x of results) {
    lines.push(`[${x.status}] ${x.name}: ${x.detail}`);
    if (x.hint && x.status !== "PASS") lines.push(`        fix: ${x.hint}`);
  }
  lines.push("", "Summary: " + summarize(results).text);
  return lines.join("\n");
}

export function chromeMajor(ua) {
  const m = /Chrome\/(\d+)/.exec(String(ua || ""));
  return m ? Number(m[1]) : 0;
}
