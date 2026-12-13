// Pure planning for deleting one node: its children move up to its parent.
// (The database work itself lives in lib/db.js.)
export function planDelete(nodes, id) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const target = byId.get(id);
  if (!target) return { remove: null, patches: [] };
  let up = target.parentId && target.parentId !== id && byId.has(target.parentId) ? target.parentId : null;
  // never hand children a parent that is itself below the deleted node (a cycle in the data)
  if (up) {
    const seen = new Set([id]);
    for (let cur = up; cur; cur = byId.get(cur)?.parentId || null) {
      if (seen.has(cur)) { up = null; break; } // the parent's own chain leads back to the deleted node
      seen.add(cur);
    }
  }
  const patches = [];
  for (const n of nodes) if (n.parentId === id && n.id !== id) patches.push({ id: n.id, parentId: up });
  return { remove: id, patches };
}

export function countsText({ nodes = 0, shots = 0, embeddings = 0 } = {}) {
  return `${nodes} page${nodes === 1 ? "" : "s"}, ${shots} screenshot${shots === 1 ? "" : "s"} and ${embeddings} search vector${embeddings === 1 ? "" : "s"}`;
}
