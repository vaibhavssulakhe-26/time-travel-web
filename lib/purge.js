// Pure planning for "Delete pages recorded before ...". No storage, no DOM.
// Times are epoch milliseconds, so time zones only matter when reading/writing the
// local date-time input (parseLocalInput / toInputValue).

// Today at 12:00 in the local time zone, as epoch ms.
export function defaultCutoff(now = Date.now()) {
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12, 0, 0, 0).getTime();
}

const p2 = (n) => String(n).padStart(2, "0");
// epoch ms -> value for <input type="datetime-local"> (local time)
export function toInputValue(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}:${p2(d.getMinutes())}`;
}
// "YYYY-MM-DDTHH:mm[:ss]" (local) -> epoch ms, or null when empty or invalid
export function parseLocalInput(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(String(v || "").trim());
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1).map((x) => (x === undefined ? 0 : Number(x)));
  const date = new Date(y, mo - 1, d, h, mi, s, 0);
  if (date.getFullYear() !== y || date.getMonth() !== mo - 1 || date.getDate() !== d) return null; // e.g. 31 February
  return date.getTime();
}

// nodes: all stored nodes. opts: { includeSample, shotIds:Set, vectorIds:Set }
// A page is removed only if time < cutoff (a page exactly at the cutoff is kept)
// and (it is not sample data, or includeSample is on).
// Survivors whose parent is removed are re-attached to their nearest surviving
// ancestor (null if none); cycles and missing parents end the walk safely.
export function planPurge(nodes, cutoff, { includeSample = false, shotIds = new Set(), vectorIds = new Set() } = {}) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const remove = new Set();
  if (Number.isFinite(cutoff)) {
    for (const n of nodes) if (n.time < cutoff && (includeSample || n.sample !== true)) remove.add(n.id);
  }
  const patches = [];
  for (const n of nodes) {
    if (remove.has(n.id) || !n.parentId || !remove.has(n.parentId)) continue;
    let up = null;
    const seen = new Set([n.id]);
    for (let cur = n.parentId; cur; cur = byId.get(cur) ? byId.get(cur).parentId || null : null) {
      if (seen.has(cur)) { up = null; break; } // cycle
      seen.add(cur);
      if (!remove.has(cur) && byId.has(cur)) { up = cur; break; }
      if (!byId.has(cur)) break; // missing parent: nothing survives above this point
    }
    patches.push({ id: n.id, parentId: up });
  }
  const removeIds = [...remove];
  let oldest = null, newest = null;
  for (const id of removeIds) {
    const t = byId.get(id).time;
    if (oldest === null || t < oldest) oldest = t;
    if (newest === null || t > newest) newest = t;
  }
  return {
    removeIds, patches,
    preview: {
      pages: removeIds.length,
      screenshots: removeIds.filter((id) => shotIds.has(id)).length,
      vectors: removeIds.filter((id) => vectorIds.has(id)).length,
      oldest, newest,
      remaining: nodes.length - removeIds.length,
    },
  };
}

export function previewText(pv, fmt = (t) => new Date(t).toLocaleString()) {
  if (!pv.pages) return "Nothing to delete before that time.";
  return `Would delete ${pv.pages} page${pv.pages === 1 ? "" : "s"}, ${pv.screenshots} screenshot${pv.screenshots === 1 ? "" : "s"} and ${pv.vectors} search vector${pv.vectors === 1 ? "" : "s"}.\nOldest: ${fmt(pv.oldest)}\nNewest: ${fmt(pv.newest)}\n${pv.remaining} page${pv.remaining === 1 ? "" : "s"} would remain.`;
}

export const canConfirm = (typed, pv) => typed === "DELETE" && !!pv && pv.pages > 0;
