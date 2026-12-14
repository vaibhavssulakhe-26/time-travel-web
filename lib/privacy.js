// "What leaves your device": the plain facts, as data. The Settings table is drawn from these lists and tests compare
// them with the code (background.js node fields, lib/cloud.js PAGE_FIELDS, lib/search.js buildEmbedText).
import { PAGE_FIELDS, ENC_FIELD } from "./cloud.js";

// Fields of a page record in this browser's IndexedDB (store "nodes"). syncedAt and syncHash are local sync marks.
export const LOCAL_NODE_FIELDS = ["id", "url", "title", "time", "snippet", "parentId", "parentConfidence", "navType", "tabId", "openerTabId", "hasShot", "shotStatus", "sample", "imported", "trackMode", "sessionId", "syncedAt", "syncHash"];
// Other things kept only in this browser.
export const LOCAL_OTHER = [
  "Screenshots (small JPEGs, store 'shots', capped at about 300 MB)",
  "Search vectors (store 'embeddings')",
  "Saved assistant chats and cached AI summaries (stores 'chats' and 'summaries')",
  "Settings (pause, exclude list, theme, layout, AI provider settings) in chrome.storage.local",
  "Your own AI provider keys and, if you sign in, the sign-in tokens, in chrome.storage.local only (never in backups, never uploaded)",
];
// Uploaded only if cloud sync is on (opt-in), per page. Page text, screenshots, vectors, chats and keys are never uploaded.
export const SYNC_FIELDS = [...PAGE_FIELDS];
export const SYNC_EXTRA = [ENC_FIELD];
export const SYNC_CONSENT_FIELDS = ["version", "acceptedAt", "syncEnabled"];
// Sent to an AI provider only if one is set. Local Ollama stays on this computer; a cloud provider is OFF by default.
export const AI_EMBED_FIELDS = ["title", "domain", "snippet"];           // lib/search.js buildEmbedText, after redaction
export const AI_CHAT_FIELDS = ["title", "host", "date", "snippet"];       // lib/rag.js buildContext, after redaction
export const NEVER = ["Screenshots", "Search vectors", "Saved chats", "API keys and sign-in tokens", "Sample pages (cloud sync)", "Excluded sites (everything)"];

export const ROWS = [
  { what: "Page records", fields: LOCAL_NODE_FIELDS.join(", "), local: "Yes, in this browser", sync: "Only if you turn cloud sync on: " + SYNC_FIELDS.join(", "), ai: "No (only the parts listed below)" },
  { what: "Page text snippet", fields: "snippet (Research mode and sessions only; Light mode stores none; emails, phone and card numbers and token-like strings are masked before it is stored)", local: "Only in Research mode", sync: "Never", ai: "Title, website and masked snippet go to the AI provider you chose, to build search vectors and answers" },
  { what: "Screenshots and search vectors", fields: "JPEG images, number lists", local: "Yes", sync: "Never", ai: "Never (vectors come back from the provider; images are not sent)" },
  { what: "Assistant chats and summaries", fields: "text you asked and answers", local: "Yes", sync: "Never", ai: "Your question and the numbered page excerpts go to the chat provider (local Ollama by default)" },
  { what: "Provider keys and sign-in tokens", fields: "API keys, idToken, refreshToken", local: "Yes, chrome.storage.local only", sync: "Never", ai: "A key is sent only to its own provider as a login header" },
];

export function renderLeave(container, doc) {
  const el = (tag, text, cls) => { const e = doc.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.append(doc.createTextNode(text)); return e; };
  container.replaceChildren();
  container.append(el("p", "Nothing leaves this device unless you choose it. Cloud sync and cloud AI are both off by default.", "hint"));
  const table = el("table", undefined, "leaveTable");
  const head = el("tr");
  for (const h of ["What", "Stored here", "Uploaded if sync is on", "Sent to an AI provider"]) head.append(el("th", h));
  table.append(head);
  for (const r of ROWS) {
    const tr = el("tr");
    const first = el("td"); first.append(el("strong", r.what), doc.createTextNode(": " + r.fields));
    tr.append(first, el("td", r.local), el("td", r.sync), el("td", r.ai));
    table.append(tr);
  }
  container.append(table);
  container.append(el("p", "Never uploaded or sent: " + NEVER.join(", ") + ".", "hint"));
  container.append(el("p", "Before anything is stored or uploaded, tracking parameters, passwords in addresses and token fragments are removed from page addresses.", "hint"));
}
