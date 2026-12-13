// Diagnostics log: the last 50 events, with URLs, keys and long tokens removed.
// Pure functions here; lib/diaglog.js stores them in chrome.storage.local.
export const MAX_EVENTS = 50;
const MAX_MSG = 160;

// Remove anything that could identify a page or a secret.
export function redact(text) {
  return String(text == null ? "" : text)
    .replace(/\b(?:https?|chrome-extension|file|ftp|wss?):\/\/[^\s"'<>)]+/gi, "[url]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+\/=-]+/gi, "Bearer [redacted]")
    .replace(/\b(?:sk|pk|rk|key|tok|api)[-_][A-Za-z0-9_-]{8,}\b/gi, "[redacted]")
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, "[redacted]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_MSG);
}

// kind: short tag such as "error", "capture", "index", "backup", "search", "settings".
export function makeEvent(kind, message, now = Date.now()) {
  return { t: now, kind: redact(kind).slice(0, 20) || "event", msg: redact(message) };
}

export function pushEvent(list, ev, max = MAX_EVENTS) {
  const out = [...(Array.isArray(list) ? list : []), ev];
  return out.length > max ? out.slice(out.length - max) : out;
}

export function formatDiagnostics(list, meta = {}) {
  const head = [
    "Time-Travel Web diagnostics",
    `version: ${meta.version || "?"}`,
    `generated: ${new Date(meta.now || Date.now()).toISOString()}`,
    `pages: ${meta.nodes ?? "?"}`,
    "(no URLs, page text or keys are included)",
    "",
  ];
  const lines = (list || []).map((e) => `${new Date(e.t).toISOString()} [${e.kind}] ${e.msg}`);
  return head.concat(lines.length ? lines : ["(no events)"]).join("\n");
}
