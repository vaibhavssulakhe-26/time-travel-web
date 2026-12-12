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
