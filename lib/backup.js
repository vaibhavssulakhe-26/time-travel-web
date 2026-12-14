// Backup file format, validation and merge. Pure: no DOM, no chrome.*.
// Never contains the API key or any provider credentials; the import ignores
// provider settings on purpose (a crafted file must not redirect your data).
import { cleanUrl } from "./urlclean.js";
import { redactText } from "./redact.js";
export const FORMAT = "ttw-backup";
export const VERSION = 1;
export const MAX_NODES = 50000;
export const MAX_FILE_BYTES = 250 * 1024 * 1024;
const MAX_SHOT_CHARS = 600000; // base64 chars per screenshot
const LAYOUT_NAMES = ["line", "arc", "loop", "flow"];

const str = (v, max) => (typeof v === "string" ? v.slice(0, max) : "");

// Settings that go into a backup (provider shown for reference, never the key).
export function pickSettings(s = {}) {
  return {
    paused: !!s.paused,
    excludeUser: Array.isArray(s.excludeUser) ? s.excludeUser.filter((x) => typeof x === "string").slice(0, 500) : [],
    effects: s.effects !== false,
    stripLayout: LAYOUT_NAMES.includes(s.stripLayout) ? s.stripLayout : "flow",
    embedProvider: s.embedProvider === "api" ? "api" : "ollama",
    embedBaseUrl: typeof s.embedBaseUrl === "string" ? s.embedBaseUrl : "",
    embedModel: typeof s.embedModel === "string" ? s.embedModel : "",
  };
}

// shots: optional array of { nodeId, dataUrl }.
export function buildBackup({ nodes, settings, shots = null, sessions = null, now = Date.now() }) {
  const out = {
    format: FORMAT, version: VERSION, exportedAt: now,
    settings: pickSettings(settings),
    nodes: nodes.map(cleanNode).filter(Boolean),
  };
  if (shots) out.shots = shots.filter((s) => s && typeof s.dataUrl === "string");
  out.sessions = cleanSessions(sessions); // names and types of your own sessions; older builds ignore this field
  return out;
}

export function cleanNode(n) {
  if (!n || typeof n !== "object") return null;
  if (typeof n.id !== "string" || !n.id || n.id.length > 100) return null;
  if (typeof n.url !== "string" || !/^https?:\/\//i.test(n.url) || n.url.length > 4000) return null;
  if (typeof n.time !== "number" || !Number.isFinite(n.time) || n.time <= 0) return null;
  return {
    // an imported file is untrusted: tracking parameters, credentials and token fragments leave the address, and sensitive patterns leave the text
    id: n.id, url: cleanUrl(n.url), title: redactText(str(n.title, 500)) || cleanUrl(n.url), time: Math.round(n.time),
    snippet: redactText(str(n.snippet, 1500)),
    parentId: typeof n.parentId === "string" && n.parentId ? n.parentId : null,
    tabId: null,
    hasShot: false, // set by the importer only when a screenshot is actually restored
    shotStatus: str(n.shotStatus, 120),
    sample: n.sample === true,
    ...(n.trackMode === "light" || n.trackMode === "research" ? { trackMode: n.trackMode } : {}),
    sessionId: typeof n.sessionId === "string" && n.sessionId && n.sessionId.length <= 100 ? n.sessionId : null, // older backups have none: no session
    ...(n.imported === true ? { imported: true } : {}),
  };
}

// Parse and validate file text. Returns { ok:true, nodes, settings, shots, skipped } or { ok:false, error }.
export function parseBackup(text) {
  if (typeof text !== "string" || !text.trim()) return { ok: false, error: "The file is empty." };
  if (text.length > MAX_FILE_BYTES) return { ok: false, error: "The file is too large to import." };
  let d;
  try { d = JSON.parse(text); } catch { return { ok: false, error: "This is not a valid JSON file." }; }
  if (!d || typeof d !== "object" || Array.isArray(d)) return { ok: false, error: "This is not a Time-Travel Web backup." };
  if (d.format !== FORMAT) return { ok: false, error: "This is not a Time-Travel Web backup (wrong format marker)." };
  if (typeof d.version !== "number" || d.version > VERSION || d.version < 1) return { ok: false, error: `Unsupported backup version ${String(d.version)}. This build reads version ${VERSION}.` };
  if (!Array.isArray(d.nodes)) return { ok: false, error: "The backup has no list of pages." };
  if (d.nodes.length > MAX_NODES) return { ok: false, error: `The backup has more than ${MAX_NODES} pages; refusing to import.` };
  const nodes = [];
  const seen = new Set();
  let skipped = 0;
  for (const raw of d.nodes) {
    const n = cleanNode(raw);
    if (!n || seen.has(n.id)) { skipped++; continue; }
    seen.add(n.id);
    nodes.push(n);
  }
  if (!nodes.length) return { ok: false, error: d.nodes.length ? "None of the pages in this file are valid." : "The backup contains no pages." };
  const shots = [];
  if (Array.isArray(d.shots)) {
    for (const s of d.shots) {
      if (s && typeof s.nodeId === "string" && seen.has(s.nodeId) && typeof s.dataUrl === "string"
        && s.dataUrl.startsWith("data:image/jpeg;base64,") && s.dataUrl.length <= MAX_SHOT_CHARS) shots.push({ nodeId: s.nodeId, dataUrl: s.dataUrl });
    }
  }
  return { ok: true, nodes, shots, skipped, settings: safeSettings(d.settings), sessions: cleanSessions(d.sessions) };
}

// Sessions in a backup (optional: backups made before sessions existed simply have none). An imported session is never "active".
export function cleanSessions(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set(), out = [];
  for (const s of list.slice(0, 5000)) {
    if (!s || typeof s !== "object" || typeof s.id !== "string" || !s.id || s.id.length > 100 || seen.has(s.id)) continue;
    if (typeof s.startedAt !== "number" || !Number.isFinite(s.startedAt) || s.startedAt <= 0) continue;
    seen.add(s.id);
    out.push({ id: s.id, name: str(s.name, 60) || "Session", type: s.type === "study" ? "study" : "research", startedAt: Math.round(s.startedAt), endedAt: Number.isFinite(s.endedAt) ? Math.round(s.endedAt) : null, active: false });
  }
  return out;
}
// Existing local sessions win; an import only adds the ones you do not have.
export function mergeSessions(existing, incoming) {
  const have = new Set((existing || []).map((s) => s.id));
  return (incoming || []).filter((s) => !have.has(s.id));
}

// Only harmless preferences survive an import. No provider, URL or key fields.
export function safeSettings(s) {
  if (!s || typeof s !== "object") return {};
  const out = {};
  if (typeof s.effects === "boolean") out.effects = s.effects;
  if (LAYOUT_NAMES.includes(s.stripLayout)) out.stripLayout = s.stripLayout;
  if (Array.isArray(s.excludeUser)) out.excludeUser = s.excludeUser.filter((x) => typeof x === "string" && x.trim()).slice(0, 500);
  return out;
}

// Merge by id. Existing local nodes win (an import never overwrites what you have).
// A dangling parent link becomes null. Returns { add, present, restoredShotIds }.
export function mergeNodes(existing, incoming, shotIds = new Set()) {
  const have = new Set(existing.map((n) => n.id));
  const all = new Set([...have, ...incoming.map((n) => n.id)]);
  const add = [];
  let present = 0;
  for (const n of incoming) {
    if (have.has(n.id)) { present++; continue; }
    add.push({ ...n, parentId: n.parentId && all.has(n.parentId) ? n.parentId : null, hasShot: shotIds.has(n.id) });
  }
  return { add, present };
}

export function mergeExclude(current, incoming) {
  const out = [...current];
  for (const e of incoming || []) if (!out.includes(e)) out.push(e);
  return out;
}
