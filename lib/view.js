// Pure helpers for the Source filter and the "Hide my data" mask.
// "Mine" = every node that is not flagged sample (recorded and imported pages).
import { redact } from "./diag.js";

export const SOURCES = ["all", "mine", "sample"];
export const normalizeSource = (s) => (SOURCES.includes(s) ? s : "all");
export const isMine = (n) => !!n && n.sample !== true;

export function sourceFilter(nodes, source) {
  const s = normalizeSource(source);
  if (s === "all") return nodes;
  return nodes.filter((n) => (s === "sample" ? n.sample === true : isMine(n)));
}

// Visible label when the filter is not All (empty string for All).
export function sourceLabel(source) {
  const s = normalizeSource(source);
  return s === "mine" ? "Showing only my pages" : s === "sample" ? "Showing only SAMPLE pages" : "";
}

export const HIDDEN_TITLE = "Hidden page";
export const HIDDEN_PREFIX = "hidden://";

// With hide ON, "Mine" nodes lose title, url, snippet and screenshot flag; sample nodes are untouched.
export function maskNode(n, hide) {
  if (!hide || !isMine(n)) return n;
  return { ...n, title: HIDDEN_TITLE, url: HIDDEN_PREFIX + n.id, snippet: "", hasShot: false, shotStatus: "" };
}
export const maskAll = (nodes, hide) => (hide ? nodes.map((n) => maskNode(n, true)) : nodes);
export const isMasked = (n, hide) => !!hide && isMine(n);

// Turn a masked placeholder url back into the real one (for opening a page on purpose).
export function realUrl(url, rawById) {
  if (typeof url === "string" && url.startsWith(HIDDEN_PREFIX)) {
    const n = rawById.get(url.slice(HIDDEN_PREFIX.length));
    return n ? n.url : null;
  }
  return url;
}
