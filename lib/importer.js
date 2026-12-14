import { cleanUrl } from "./urlclean.js";
import { redactText } from "./redact.js";
// Turn chrome.history items into nodes (title + URL only). Pure.
import { isExcluded } from "./exclude.js";

export const DUP_WINDOW_MS = 5 * 60 * 1000;
const DAY = 86400000;

function hash(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

export function historyToNodes(items, existing = [], { excludeUser = [], now = Date.now(), days = 30, max = 300 } = {}) {
  const cutoff = now - days * DAY;
  const timesByUrl = new Map();
  const ids = new Set();
  for (const n of existing) {
    ids.add(n.id);
    if (!timesByUrl.has(n.url)) timesByUrl.set(n.url, []);
    timesByUrl.get(n.url).push(n.time);
  }
  const out = [];
  const sorted = [...items].sort((a, b) => (b.lastVisitTime || 0) - (a.lastVisitTime || 0));
  let skipped = 0;
  for (const it of sorted) {
    if (out.length >= max) break;
    const t = Math.round(it && it.lastVisitTime ? it.lastVisitTime : 0);
    if (!it || !it.url || !t || t < cutoff || t > now + 60000) { skipped++; continue; }
    if (isExcluded(it.url, excludeUser)) { skipped++; continue; }
    const clean = cleanUrl(it.url);
    const near = (timesByUrl.get(clean) || []).some((x) => Math.abs(x - t) <= DUP_WINDOW_MS);
    const id = `imp-${t}-${hash(it.url)}`;
    if (near || ids.has(id)) { skipped++; continue; }
    ids.add(id);
    out.push({
      id, url: clean, title: redactText(it.title || "") || clean, time: t, snippet: "", parentId: null, tabId: null,
      hasShot: false, shotStatus: "imported (no screenshot)", sample: false, imported: true,
    });
  }
  return { nodes: out, skipped };
}
