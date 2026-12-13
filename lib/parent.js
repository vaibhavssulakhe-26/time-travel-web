// Pure heuristics for parent links and de-duplication.
// Limits (documented in README): typed URLs, bookmarks, reloads and keyword
// searches may have no parent; same-tab link clicks are a best guess.

// lastNodeId: most recent node recorded in this same tab.
// openerNodeId: latest node of the tab that opened this tab (new-tab link).
export function resolveParent({ lastNodeId = null, openerNodeId = null } = {}) {
  return lastNodeId || openerNodeId || null;
}

// Same URL as this tab's previous node = reload / SPA no-op: don't add a node.
export function isDuplicateVisit(lastUrl, url) {
  if (!lastUrl) return false;
  return sameUrl(lastUrl, url);
}

// Equal ignoring the #fragment. False if either is missing.
export function sameUrl(a, b) {
  if (!a || !b) return false;
  return stripHash(a) === stripHash(b);
}

function stripHash(u) {
  const i = u.indexOf("#");
  return i === -1 ? u : u.slice(0, i);
}

export const DEDUPE_WINDOW_MS = 30000;

// What to do with a finished page load.
//   last: { id, url, at, parentId } for this tab (or null)
// "update": same URL in the same tab within 30 s -> refresh that node, no new node
// "new":    anything else; parent is the previous node (or, for a revisit of the
//           same URL after the window, that node's own parent so no a->a chain)
export function visitAction(last, url, now, windowMs = DEDUPE_WINDOW_MS) {
  if (last && sameUrl(last.url, url)) {
    if (now - (last.at || 0) <= windowMs) return { kind: "update", nodeId: last.id };
    return { kind: "new", lastNodeId: last.parentId || null };
  }
  return { kind: "new", lastNodeId: last ? last.id : null };
}

// Fields to refresh on an existing node; only changed, non-empty values.
export function refreshPatch(node, page) {
  const patch = {};
  if (page.title && page.title !== node.title) patch.title = page.title;
  if (page.snippet && page.snippet !== node.snippet) patch.snippet = page.snippet;
  return patch;
}
