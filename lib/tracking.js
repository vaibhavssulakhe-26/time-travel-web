// Tracking modes, research/study sessions, the "looks like research" nudge and the storage breakdown. Pure: no DOM, no storage.
//  light    (default): only the cleaned URL, title, domain, time, parent link and navType. No snippet, no screenshot, no embedding.
//  research:           the full capture (snippet, screenshot, search vector).
//  off:                nothing is recorded (the Pause switch maps to this).
// A page with a password field is never captured in any mode.
import { FILLER } from "./stopwords.js";

export const MODES = ["light", "research", "off"];
export const DEFAULT_MODE = "light";
export const normalizeMode = (m) => (MODES.includes(m) ? m : DEFAULT_MODE);
export const SESSION_TYPES = ["research", "study"];

// What is recorded right now: Pause is "off"; an active session is "research"; otherwise the chosen mode.
export function effectiveMode({ paused = false, trackingMode = DEFAULT_MODE, activeSession = null } = {}) {
  if (paused || normalizeMode(trackingMode) === "off") return "off";
  if (activeSession && activeSession.id) return "research";
  return normalizeMode(trackingMode);
}

// The capture decision for one finished page load.
export function captureDecision({ mode, page, activeSession = null }) {
  if (mode === "off") return { capture: false, reason: "off" };
  if (!page) return { capture: false, reason: "no page" };
  if (page.hasPassword) return { capture: false, reason: "password" }; // never, in any mode
  const research = mode === "research";
  return { capture: true, reason: research ? "research" : "light", trackMode: research ? "research" : "light", keepSnippet: research, takeShot: research, embed: research, sessionId: research && activeSession ? activeSession.id : null };
}
// Pages stored in light mode have no text to embed.
export const needsIndex = (node) => node.trackMode !== "light";

// ---- sessions
export const cleanName = (s) => String(s == null ? "" : s).replace(/\s+/g, " ").trim().slice(0, 60);
export const activeOf = (sessions) => (sessions || []).find((s) => s.active) || null;

// Starts a session. Only one can be active: returns { error } when one already is, or the name is empty.
export function startSession(sessions, { name, type = "research", now = Date.now(), id = null }) {
  const nm = cleanName(name);
  if (!nm) return { error: "Give the session a name." };
  if (activeOf(sessions)) return { error: "A session is already active. Stop it first." };
  const session = { id: id || `ses-${now.toString(36)}-${(sessions || []).length}`, name: nm, type: SESSION_TYPES.includes(type) ? type : "research", startedAt: now, endedAt: null, active: true };
  return { session, sessions: [...(sessions || []), session] };
}
export function stopSession(sessions, now = Date.now()) {
  const a = activeOf(sessions);
  if (!a) return { error: "No active session.", sessions: sessions || [] };
  const stopped = { ...a, active: false, endedAt: now };
  return { session: stopped, sessions: sessions.map((s) => (s.id === a.id ? stopped : s)) };
}
// The settings that change when a session starts / stops: the mode is research during it and returns to light on Stop.
export const settingsOnStart = (session) => ({ trackingMode: "research", activeSession: { id: session.id, name: session.name, type: session.type } });
export const settingsOnStop = () => ({ trackingMode: "light", activeSession: null });

// Session filter for the dashboard: "all", "none" (pages without a session, including every older page) or a session id.
export function filterBySession(nodes, filter) {
  if (!filter || filter === "all") return nodes;
  if (filter === "none") return nodes.filter((n) => !n.sessionId);
  return nodes.filter((n) => n.sessionId === filter);
}
// Rows for the List view: name, type, date range and page count (newest first).
export function sessionRows(sessions, nodes) {
  const count = new Map();
  for (const n of nodes) if (n.sessionId) count.set(n.sessionId, (count.get(n.sessionId) || 0) + 1);
  return [...(sessions || [])].sort((a, b) => b.startedAt - a.startedAt).map((s) => ({ id: s.id, name: s.name, type: s.type, startedAt: s.startedAt, endedAt: s.endedAt, active: !!s.active, count: count.get(s.id) || 0 }));
}

// ---- the nudge: "Looks like research. Start a session?" It only ever SUGGESTS; nothing starts or changes by itself.
export const NUDGE_MIN_PAGES = 3, NUDGE_WINDOW_MS = 10 * 60 * 1000;
const termsOf = (n) => {
  const out = new Set();
  const add = (w) => { const t = w.toLowerCase(); if (t.length >= 4 && !FILLER.has(t) && !/^\d+$/.test(t)) out.add(t); };
  for (const w of String(n.title || "").normalize("NFKD").replace(/\p{M}+/gu, "").split(/[^\p{L}\p{N}]+/u)) add(w);
  try { const h = new URL(n.url).hostname.replace(/^www\./, "").split("."); if (h.length >= 2) add(h[h.length - 2]); } catch {}
  return out;
};
// pages: recent pages { url, title, time, sample?, imported? }. dismissedUntil: ms timestamp (No / Not today).
export function shouldNudge({ pages, now = Date.now(), activeSession = null, dismissedUntil = 0, minPages = NUDGE_MIN_PAGES, windowMs = NUDGE_WINDOW_MS }) {
  if (activeSession || now < dismissedUntil) return { fire: false, term: null, count: 0 };
  const recent = (pages || []).filter((n) => !n.sample && !n.imported && n.time <= now && now - n.time <= windowMs);
  if (recent.length < minPages) return { fire: false, term: null, count: recent.length };
  const byTerm = new Map();
  for (const n of recent) for (const t of termsOf(n)) byTerm.set(t, (byTerm.get(t) || 0) + 1);
  let best = null;
  for (const [t, c] of byTerm) if (c >= minPages && (!best || c > best.count || (c === best.count && t < best.term))) best = { term: t, count: c };
  return best ? { fire: true, ...best } : { fire: false, term: null, count: 0 };
}
export const endOfToday = (now = Date.now()) => { const d = new Date(now); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime(); };
export const suggestedName = (term) => (term ? term.charAt(0).toUpperCase() + term.slice(1) + " research" : "Research");

// ---- storage breakdown (approximate sizes)
const VEC_BYTES = 768 * 4;
export function storageBreakdown({ nodes, shots = [], embeddingCount = 0, dims = 768 }) {
  const meta = (n) => 120 + String(n.url || "").length + String(n.title || "").length + String(n.snippet || "").length;
  const out = { light: { pages: 0, bytes: 0 }, session: { pages: 0, bytes: 0 }, research: { pages: 0, bytes: 0 }, screenshots: { count: shots.length, bytes: shots.reduce((a, s) => a + (s.size || 0), 0) }, index: { vectors: embeddingCount, bytes: embeddingCount * (dims ? dims * 4 : VEC_BYTES) } };
  for (const n of nodes) {
    const k = n.sessionId ? "session" : n.trackMode === "light" ? "light" : "research";
    out[k].pages++; out[k].bytes += meta(n);
  }
  return out;
}
export const LIGHT_NOTE = "Light mode stores no snippets, screenshots or search index.";
