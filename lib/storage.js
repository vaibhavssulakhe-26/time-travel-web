// Pure helpers for storage usage, the screenshot cap and the node-count warning.
export const SHOT_CAP_BYTES = 300 * 1024 * 1024;
export const NODE_WARN = 4000;

export function formatBytes(n) {
  n = Number(n) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1048576).toFixed(1)} MB`;
  return `${(n / 1073741824).toFixed(2)} GB`;
}

// shots: [{ nodeId, time, size }] in any order. Returns the nodeIds to drop,
// oldest first, so that the remaining total is <= cap. Nodes are never touched.
export function pickShotsToPrune(shots, cap = SHOT_CAP_BYTES) {
  let total = 0;
  for (const s of shots) total += s.size || 0;
  if (total <= cap) return [];
  const out = [];
  for (const s of [...shots].sort((a, b) => a.time - b.time)) {
    if (total <= cap) break;
    out.push(s.nodeId);
    total -= s.size || 0;
  }
  return out;
}

export function nodeWarning(count) {
  return count >= NODE_WARN
    ? `You have ${count} saved pages. The strip shows only the newest 60 and very large archives get slower. Export a backup, then delete pages you no longer need (nothing is deleted automatically).`
    : "";
}

export function usageText({ nodes, shots, shotBytes, quota, usage }) {
  const parts = [`${nodes} pages`, `${shots} screenshots (${formatBytes(shotBytes)} of ${formatBytes(SHOT_CAP_BYTES)} cap)`];
  if (usage != null) parts.push(`browser reports ${formatBytes(usage)} used${quota ? " of " + formatBytes(quota) : ""}`);
  return parts.join(" · ");
}
