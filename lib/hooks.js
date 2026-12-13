// Parent "hooks" (the amber curves between a page and the page that led to it).
// Full strength only near the focus and at branch forks; elsewhere a faint line, so many
// close pages do not make a dense zigzag.
export const HOOK_NEAR = 8;     // positions either side of the focus
export const HOOK_FAINT = 0.14; // strength of every other hook

// Indexes of nodes that have two or more children (branch forks).
export function forkIndexes(nodes) {
  const kids = new Map();
  for (const n of nodes) if (n.parentId) kids.set(n.parentId, (kids.get(n.parentId) || 0) + 1);
  const out = new Set();
  nodes.forEach((n, i) => { if ((kids.get(n.id) || 0) > 1) out.add(i); });
  return out;
}

// a = index of the parent, b = index of the child. Returns 1 (full) or HOOK_FAINT.
export function hookStrength({ a, b, focusIdx, forks = new Set(), near = HOOK_NEAR, faint = HOOK_FAINT }) {
  if (forks.has(a) || forks.has(b)) return 1;
  return Math.min(Math.abs(a - focusIdx), Math.abs(b - focusIdx)) <= near ? 1 : faint;
}
