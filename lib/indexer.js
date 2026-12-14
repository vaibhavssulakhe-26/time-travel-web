// Background embedding queue runtime, shared by the service worker and the dashboard.
// Concurrency 1 is enforced across both with a Web Lock. Progress goes to
// chrome.storage.local.indexStatus (read by the dashboard); retry state to indexState.
// Nothing here logs page text or keys.
import { getAllNodes, getEmbeddingKeys, putEmbeddingsBulk } from "./db.js";
import { getSettings, getEmbedConfig } from "./settings.js";
import { isExcluded } from "./exclude.js";
import { buildEmbedText, DOC_PREFIX } from "./search.js";
import { redactText } from "./redact.js";
import { needsIndex } from "./tracking.js";
import { embed, embedKey, activeModel, providerId, validateApiConfig, EmbedError } from "./embed.js";
import { logEvent } from "./diaglog.js";
import { freshState, nextState, planQueue, statusText, isLlmBusy } from "./indexq.js";

let timer = null;

async function publish(text, extra = {}) {
  try { await chrome.storage.local.set({ indexStatus: { text, at: Date.now(), ...extra } }); } catch {}
}

function schedule(ms) {
  clearTimeout(timer);
  timer = setTimeout(() => kickIndexer().catch(() => {}), Math.max(1000, ms));
}

const FLUSH_EVERY = 10; // vectors are written in batches of 10 (one IndexedDB transaction each)

async function loop() {
  const pending = [];
  const flush = async () => { if (pending.length) { const b = pending.splice(0); await putEmbeddingsBulk(b); } };
  try { await run(pending, flush); } finally { await flush().catch(() => {}); }
}

async function run(pending, flush) {
  const { indexState } = await chrome.storage.local.get("indexState");
  let state = { ...freshState(), ...(indexState || {}) };
  let nodes = await getAllNodes();
  const have = await getEmbeddingKeys();
  let sinceReload = 0;
  while (true) {
    const [s, cfg] = await Promise.all([getSettings(), getEmbedConfig()]);
    if (s.paused) return publish(statusText({ paused: true }), { total: 0, done: 0 });
    try { // the assistant is generating: wait (the assistant also kicks the queue when it finishes)
      const { llmBusy } = await chrome.storage.local.get("llmBusy");
      if (isLlmBusy(llmBusy)) { schedule(5000); return publish("Indexing paused while the assistant answers", { waiting: true }); }
    } catch {}
    if (cfg.provider === "api" && validateApiConfig(cfg)) return publish(statusText({ notConfigured: true }), { total: 0, done: 0 });
    const key = embedKey(cfg);
    const plan = planQueue({ nodes, have, key, skip: (n) => isExcluded(n.url, s.excludeUser) || !needsIndex(n), state });
    if (!plan.todo.length) return publish(statusText({ total: plan.total, done: plan.done, ready: true, gaveUp: plan.gaveUp }), { total: plan.total, done: plan.done, ready: true });
    const now = Date.now();
    if (state.nextAt > now) {
      schedule(state.nextAt - now);
      return publish(statusText({ total: plan.total, done: plan.done, kind: state.kind || "wait", waitMs: state.nextAt - now }), { total: plan.total, done: plan.done, waiting: true });
    }
    await publish(statusText({ total: plan.total, done: plan.done }), { total: plan.total, done: plan.done });
    const n = plan.todo[0];
    try {
      const vec = await embed(DOC_PREFIX + redactText(buildEmbedText(n)), cfg) /* masked before it reaches any provider */;
      pending.push({ nodeId: n.id, vec, provider: providerId(cfg), model: activeModel(cfg) });
      have.set(n.id, key);
      if (pending.length >= FLUSH_EVERY) await flush();
      state = nextState(state, { ok: true, nodeId: n.id }, Date.now());
    } catch (e) {
      const kind = e instanceof EmbedError ? e.kind : "http";
      if (state.kind !== kind) logEvent("index", "embedding failed: " + kind); // once per change, not per retry
      state = nextState(state, { ok: false, kind, nodeId: n.id }, Date.now());
    }
    await chrome.storage.local.set({ indexState: state });
    if (++sinceReload >= 50) { nodes = await getAllNodes(); sinceReload = 0; } // pick up pages saved meanwhile
  }
}

// Start (or no-op if another context is already running) the queue.
export async function kickIndexer() {
  clearTimeout(timer);
  if (!navigator.locks) return loop();
  return navigator.locks.request("ttw-index", { ifAvailable: true }, (lock) => (lock ? loop() : undefined));
}

// Forget backoff (e.g. the user changed provider/model or pressed Test connection successfully).
export async function resetIndexState() {
  await chrome.storage.local.set({ indexState: freshState() });
}
