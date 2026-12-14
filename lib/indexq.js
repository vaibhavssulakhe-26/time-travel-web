// Pure scheduling logic for the background embedding queue (no network, no storage).
// State (persisted by the caller): { failures, kind, nextAt, attempts: {nodeId: n} }
export const MAX_NODE_ATTEMPTS = 3;
export const BACKOFF_BASE_MS = 15000;
export const BACKOFF_MAX_MS = 10 * 60 * 1000;

export const freshState = () => ({ failures: 0, kind: null, nextAt: 0, attempts: {} });

// Kinds that mean "the provider as a whole is unavailable": the queue pauses and
// resumes once a later attempt succeeds. "http" is treated as a node-level problem.
export const PROVIDER_DOWN = new Set(["offline", "timeout", "blocked", "auth", "model", "ratelimit", "config"]);

export function backoffMs(failures, kind) {
  const base = kind === "ratelimit" ? BACKOFF_BASE_MS * 4 : BACKOFF_BASE_MS;
  return Math.min(BACKOFF_MAX_MS, base * 2 ** Math.max(0, failures - 1));
}

// outcome: { ok:true } | { ok:false, kind, nodeId }
export function nextState(state, outcome, now) {
  const st = { ...freshState(), ...state, attempts: { ...(state && state.attempts) } };
  if (outcome.ok) {
    delete st.attempts[outcome.nodeId];
    return { ...st, failures: 0, kind: null, nextAt: 0 };
  }
  if (PROVIDER_DOWN.has(outcome.kind)) {
    const failures = st.failures + 1;
    return { ...st, failures, kind: outcome.kind, nextAt: now + backoffMs(failures, outcome.kind) };
  }
  // A single page failed (e.g. server error for that text): retry a couple of times, then skip it.
  st.attempts[outcome.nodeId] = (st.attempts[outcome.nodeId] || 0) + 1;
  return { ...st, failures: st.failures + 1, kind: outcome.kind, nextAt: now + backoffMs(st.failures + 1, outcome.kind) };
}

// Which nodes still need a vector for `key`, newest first.
//   nodes: [{id,time,url}], have: Map id->key, skip: predicate(node)=>bool (excluded pages)
export function planQueue({ nodes, have, key, skip = () => false, state = freshState() }) {
  const eligible = nodes.filter((n) => !skip(n));
  const todo = eligible
    .filter((n) => have.get(n.id) !== key && (state.attempts[n.id] || 0) < MAX_NODE_ATTEMPTS)
    .sort((a, b) => b.time - a.time);
  const gaveUp = eligible.filter((n) => have.get(n.id) !== key && (state.attempts[n.id] || 0) >= MAX_NODE_ATTEMPTS).length;
  return { total: eligible.length, done: eligible.length - todo.length - gaveUp, todo, gaveUp };
}

// Text for the "Indexing x/y" label.
export function statusText({ total, done, paused, kind, waitMs, ready, gaveUp = 0, notConfigured = false }) {
  if (notConfigured) return "AI index: provider not configured";
  if (paused) return "Indexing paused (recording is OFF)";
  if (kind) {
    const s = Math.max(1, Math.round((waitMs || 0) / 1000));
    return `Indexing ${done}/${total}: provider unavailable, retrying in ${s < 90 ? s + " s" : Math.round(s / 60) + " min"}`;
  }
  if (ready) return total ? `AI index ready (${done}/${total})${gaveUp ? `, ${gaveUp} skipped` : ""}` : "";
  return `Indexing ${done}/${total}`;
}

// The assistant sets chrome.storage.local.llmBusy = <timestamp> while a generation runs; the queue waits.
// A stale mark (older than 3 minutes, e.g. the dashboard was closed mid-answer) is ignored.
export const LLM_BUSY_MAX_MS = 3 * 60 * 1000;
export function isLlmBusy(mark, now = Date.now()) {
  return typeof mark === "number" && mark > 0 && now - mark < LLM_BUSY_MAX_MS;
}
