// Pure heuristics for parent links and de-duplication.
// Limits (documented in README): typed URLs, bookmarks, reloads and keyword
// searches may have no parent; same-tab link clicks are a best guess.

// Legacy helper: lastNodeId = most recent node in this tab, openerNodeId = latest node of the opener tab.
export function pickParentId({ lastNodeId = null, openerNodeId = null } = {}) {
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

// ---------------------------------------------------------------------------------------------
// resolveParent: decides parent, confidence and whether a finished page load is a new node.
//   confirmed: new tab opened from a source tab, or a link/form navigation inside the same tab
//   inferred:  best guess without a direct signal (same tab / opener tab, back-forward, old data)
//   unknown:   typed URL, bookmark, address-bar search, external launch -> parentId null (a separate root)
// Pure; never reads which tab is active, so switching tabs cannot change a parent.
export const OPENER_TTL_MS = 60000;
const ROOT_NAV = { typed: "typed", auto_bookmark: "bookmark", generated: "search", keyword: "search", keyword_generated: "search", start_page: "external" };

// True if `parentId` is a legal parent for `nodeId`: not itself, and (when byId is given) not below it.
export function safeParent(parentId, nodeId, byId) {
  if (!parentId) return true;
  if (nodeId && parentId === nodeId) return false;
  if (!byId || !nodeId) return true;
  const seen = new Set();
  for (let cur = parentId; cur; cur = byId.get(cur)?.parentId || null) {
    if (cur === nodeId || seen.has(cur)) return false;
    seen.add(cur);
  }
  return true;
}

// Old nodes have no parentConfidence: treat them as inferred (or unknown when they have no parent).
export function parentConfidenceOf(node) {
  if (!node || !node.parentId) return "unknown";
  return node.parentConfidence === "confirmed" || node.parentConfidence === "unknown" ? node.parentConfidence : "inferred";
}

// ctx: { url, last, opener, transitionType, qualifiers, now, navAt, nodeId, byId }
//   last:   { id, url, at, parentId, parentConfidence } latest node recorded in THIS tab, or null
//   opener: { nodeId, at } set when this tab was created from another tab (expires after 60 s)
//   transitionType / qualifiers: from webNavigation.onCommitted (null when unknown, e.g. a SPA route change)
// Returns { parentId, parentConfidence, navType, createNode, updateNodeId }.
export function resolveParent(ctx = {}) {
  const { url = "", last = null, opener = null, transitionType = null, now = Date.now(), nodeId = null, byId = null } = ctx;
  const quals = Array.isArray(ctx.qualifiers) ? ctx.qualifiers : [];
  const at = ctx.navAt != null ? ctx.navAt : now;
  const out = (parentId, parentConfidence, navType) => {
    let p = parentId || null;
    if (p && !safeParent(p, nodeId, byId)) p = null;
    return { parentId: p, parentConfidence: p ? parentConfidence : "unknown", navType, createNode: true, updateNodeId: null };
  };

  // Reload of the same URL in the same tab: refresh that node, never add one.
  if (last && sameUrl(last.url, url) && transitionType === "reload") {
    return { parentId: last.parentId || null, parentConfidence: parentConfidenceOf(last), navType: "reload", createNode: false, updateNodeId: last.id };
  }
  // No transition info: same URL within the dedupe window is a re-render of the same page.
  if (!transitionType && last && sameUrl(last.url, url) && at - (last.at || 0) <= DEDUPE_WINDOW_MS) {
    return { parentId: last.parentId || null, parentConfidence: parentConfidenceOf(last), navType: "reload", createNode: false, updateNodeId: last.id };
  }

  // Typed, bookmark, address-bar search, start page: no signal about where the user came from.
  if (ROOT_NAV[transitionType] || quals.includes("from_address_bar")) return out(null, "unknown", ROOT_NAV[transitionType] || "typed");

  const openerOk = opener && opener.nodeId && at >= (opener.at || 0) && at - (opener.at || 0) <= OPENER_TTL_MS;
  if (!last) {
    if (openerOk) return out(opener.nodeId, "confirmed", "new_tab");
    return out(null, "unknown", transitionType ? "external" : "unknown"); // nothing known: a separate root
  }

  // Same tab, earlier node exists.
  const sameAgain = sameUrl(last.url, url); // revisit of the very same URL: never chain a -> a
  const base = sameAgain ? last.parentId || null : last.id;
  if (quals.includes("forward_back")) return out(base, "inferred", "history");
  if (transitionType === "link" || transitionType === "form_submit" || transitionType === "manual_subframe") {
    return out(base, sameAgain ? "inferred" : "confirmed", sameAgain ? "revisit" : transitionType === "form_submit" ? "form" : "link");
  }
  if (!transitionType) return out(base, "inferred", sameAgain ? "revisit" : "link");
  return out(base, "inferred", sameAgain ? "revisit" : "link"); // auto_toplevel and other unknown types
}
