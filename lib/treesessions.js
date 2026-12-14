// Tree sessions: groups pages into visits that belong together. Pure; stored data is never changed and no parent is ever invented.
//  - a new session starts when the gap to the previous page is longer than `gapMs` (default 30 minutes);
//  - pages connected by parent links ALWAYS end up in the same session, whatever the gap (links are only read, never created);
//  - a "lone" page (no parent and no child among the given pages) never joins a session of linked pages, and linked pages never
//    join a session of lone pages. Consecutive lone pages within the gap stay together as one loose session, otherwise
//    every unrelated page would become a cluster of its own.
import { domainOf } from "./search.js";

export const SESSION_GAP_MS = 30 * 60 * 1000;
const byTime = (a, b) => a.time - b.time || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
export const hostOf = (url) => (String(url || "").startsWith("hidden://") ? "hidden" : domainOf(url || "") || "unknown");

const summarize = (id, list) => {
  const counts = new Map();
  for (const n of list) { const h = hostOf(n.url); counts.set(h, (counts.get(h) || 0) + 1); }
  const top = [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0];
  return { id, start: list[0].time, end: list[list.length - 1].time, topDomain: top ? top[0] : "unknown", count: list.length, nodes: list };
};
// Pages that belong to a named research/study session are grouped by that session (its sessionId wins over the time gap);
// every other page is grouped by the time gap and parent links as before.
export function groupSessions(nodes, gapMs = SESSION_GAP_MS) {
  const named = new Map(), rest = [];
  for (const n of nodes) { if (n.sessionId) { if (!named.has(n.sessionId)) named.set(n.sessionId, []); named.get(n.sessionId).push(n); } else rest.push(n); }
  const byId = [...named].map(([id, list]) => summarize("ses-" + id, list.sort(byTime)));
  const out = [...groupByTime(rest, gapMs), ...byId];
  out.sort((a, b) => b.end - a.end || (a.id < b.id ? -1 : 1));
  return out;
}

function groupByTime(nodes, gapMs) {
  const sorted = [...nodes].sort(byTime);
  const ids = new Set(sorted.map((n) => n.id));
  const hasChild = new Set();
  for (const n of sorted) if (n.parentId && n.parentId !== n.id && ids.has(n.parentId)) hasChild.add(n.parentId);
  const linked = (n) => (n.parentId && n.parentId !== n.id && ids.has(n.parentId)) || hasChild.has(n.id);

  // 1. split by time and by the lone/linked rule
  const groups = [];
  let cur = null, curLinked = 0, curLone = 0, last = null;
  for (const n of sorted) {
    const isLinked = !!linked(n);
    const split = !cur || n.time - last > gapMs || (isLinked && curLone > 0 && curLinked === 0) || (!isLinked && curLinked > 0 && curLone === 0);
    if (split) { cur = []; groups.push(cur); curLinked = 0; curLone = 0; }
    cur.push(n); last = n.time;
    if (isLinked) curLinked++; else curLone++;
  }
  // 2. parent links keep their pages together: merge the groups a link crosses
  const where = new Map();
  groups.forEach((g, i) => g.forEach((n) => where.set(n.id, i)));
  const up = groups.map((_, i) => i);
  const find = (i) => { while (up[i] !== i) { up[i] = up[up[i]]; i = up[i]; } return i; };
  for (const n of sorted) if (n.parentId && where.has(n.parentId)) { const a = find(where.get(n.id)), b = find(where.get(n.parentId)); if (a !== b) up[Math.max(a, b)] = Math.min(a, b); }
  const merged = new Map();
  groups.forEach((g, i) => { const r = find(i); if (!merged.has(r)) merged.set(r, []); merged.get(r).push(...g); });

  const sessions = [...merged.values()].map((list) => {
    list.sort(byTime);
    const counts = new Map();
    for (const n of list) { const h = hostOf(n.url); counts.set(h, (counts.get(h) || 0) + 1); }
    const top = [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0];
    return { id: "s-" + list[0].id, start: list[0].time, end: list[list.length - 1].time, topDomain: top ? top[0] : "unknown", count: list.length, nodes: list };
  });
  sessions.sort((a, b) => b.end - a.end || (a.id < b.id ? -1 : 1)); // newest first
  return sessions;
}
