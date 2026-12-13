// One embed(text, cfg) function behind two providers:
//   "ollama": local Ollama at 127.0.0.1:11434 (default)
//   "api":    user's own OpenAI-compatible endpoint, POST {base}/embeddings
// The API key is read from chrome.storage.local by the caller and only ever
// appears in the Authorization header built by buildRequest(). It is never
// logged, never stored with vectors and never part of an error message.
import { EMBED_MAX_CHARS } from "./search.js";

export const OLLAMA_URL = "http://127.0.0.1:11434";
export const OLLAMA_MODEL = "nomic-embed-text";
export const TIMEOUT_MS = 15000; // every provider call is aborted after 15 s (AbortController)

export class EmbedError extends Error {
  constructor(kind, message, status = 0) {
    super(message);
    this.kind = kind; // config | offline | timeout | blocked | auth | ratelimit | model | http
    this.status = status;
  }
}

export function normalizeBase(u) {
  return String(u || "").trim().replace(/\/+$/, "");
}

// Returns an error string, or null when the "api" config is usable.
export function validateApiConfig(cfg) {
  const base = normalizeBase(cfg.baseUrl);
  if (!base) return "Base URL is required.";
  let u;
  try { u = new URL(base); } catch { return "Base URL is not a valid URL."; }
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname);
  if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) return "Base URL must use https:// (plain http only for localhost).";
  if (u.username || u.password) return "Do not put credentials in the Base URL.";
  if (!String(cfg.model || "").trim()) return "Model is required.";
  if (!String(cfg.apiKey || "").trim()) return "API key is required.";
  return null;
}

export const activeModel = (cfg) => (cfg.provider === "api" ? String(cfg.model || "").trim() : OLLAMA_MODEL);
export const providerId = (cfg) => (cfg.provider === "api" ? "api:" + normalizeBase(cfg.baseUrl) : "ollama");
// Vectors are only comparable when this key is identical.
export const embedKey = (cfg) => `${providerId(cfg)}|${activeModel(cfg)}`;

export function buildRequest(cfg, text) {
  const input = String(text).slice(0, EMBED_MAX_CHARS + 20);
  const headers = { "Content-Type": "application/json" };
  if (cfg.provider === "api") {
    headers.Authorization = `Bearer ${String(cfg.apiKey).trim()}`;
    return { url: `${normalizeBase(cfg.baseUrl)}/embeddings`, headers, body: JSON.stringify({ model: activeModel(cfg), input }) };
  }
  return { url: `${OLLAMA_URL}/api/embed`, headers, body: JSON.stringify({ model: OLLAMA_MODEL, input }) };
}

export function parseEmbedding(provider, data) {
  const v = provider === "api"
    ? data && Array.isArray(data.data) && data.data[0] && data.data[0].embedding
    : data && Array.isArray(data.embeddings) && data.embeddings[0];
  return Array.isArray(v) && v.length ? Float32Array.from(v) : null;
}

export function classifyStatus(provider, status) {
  if (status === 401) return "auth";
  if (status === 429) return "ratelimit";
  if (status === 403) return provider === "api" ? "auth" : "blocked";
  if (status === 404) return "model";
  return "http";
}

export function messageFor(kind, provider, detail = "") {
  if (provider === "api") {
    return ({
      config: `AI provider not configured. ${detail} Using keyword search.`,
      offline: "AI provider unreachable, using keyword search.",
      timeout: "The AI provider did not answer within 15 s, using keyword search.",
      auth: "The provider rejected the API key (401/403). Check the key in AI search settings. Using keyword search.",
      ratelimit: "The provider is rate-limiting requests (429). Indexing is paused and will retry later. Using keyword search.",
      model: "Model or endpoint not found at the provider (404). Check the base URL and model name. Using keyword search.",
      http: "The AI provider returned an error. Using keyword search.",
    })[kind] || "AI provider error. Using keyword search.";
  }
  return ({
    offline: "AI search offline, using keyword search",
    timeout: "Ollama did not answer within 15 s (it may be loading the model). Using keyword search.",
    blocked: "Ollama is blocking the extension. Set OLLAMA_ORIGINS for chrome-extension://* and restart Ollama.",
    model: `Embedding model "${OLLAMA_MODEL}" not found in Ollama (install it once with: ollama pull ${OLLAMA_MODEL}). Using keyword search.`,
    http: "Ollama returned an error. Using keyword search.",
    ratelimit: "Ollama is busy (429). Using keyword search.",
    auth: "Ollama refused the request (401). Using keyword search.",
  })[kind] || "AI search error. Using keyword search.";
}

// One text per call. Returns Float32Array. Aborted after timeoutMs (default 15 s).
// opts.fetchImpl exists so tests can run without a network.
export async function embed(text, cfg, opts = {}) {
  if (cfg.provider === "api") {
    const bad = validateApiConfig(cfg);
    if (bad) throw new EmbedError("config", bad);
  }
  const req = buildRequest(cfg, text);
  const doFetch = opts.fetchImpl || fetch;
  const ctl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; ctl.abort(); }, opts.timeoutMs || TIMEOUT_MS);
  let res;
  try {
    res = await doFetch(req.url, { method: "POST", headers: req.headers, body: req.body, signal: ctl.signal });
  } catch (e) {
    // never echo details that could include request data
    throw new EmbedError(timedOut ? "timeout" : "offline", timedOut ? "timeout" : "network error");
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) throw new EmbedError(classifyStatus(cfg.provider, res.status), `HTTP ${res.status}`, res.status);
  let data;
  try { data = await res.json(); } catch { throw new EmbedError("http", "bad JSON"); }
  const v = parseEmbedding(cfg.provider, data);
  if (!v) throw new EmbedError("http", "no embedding in response");
  return v;
}

// Messages for the "Test connection" buttons. Never contain the key.
export function testMessageFor(kind, provider, detail = "") {
  if (provider === "api") {
    return ({
      config: detail || "The provider settings are incomplete.",
      offline: "Not reachable: check the Base URL and your internet connection.",
      timeout: "No answer within 15 s: the provider is too slow or the Base URL is wrong.",
      auth: "Bad key: the provider rejected the API key (401/403).",
      ratelimit: "Reachable and the key looks valid, but the provider is rate-limiting (429). Try again later.",
      model: "Endpoint or model not found (404): check the Base URL (usually ends in /v1) and the model name.",
      http: "The provider answered with an error or an unexpected format.",
    })[kind] || "Connection test failed.";
  }
  return ({
    offline: "Ollama is not reachable at 127.0.0.1:11434. Start it (ollama serve) or install it from the Ollama website.",
    timeout: "Ollama did not answer within 15 s. It may still be loading the model; try again.",
    blocked: "Ollama refused the extension (403): origins not allowed. Set OLLAMA_ORIGINS=chrome-extension://* and restart Ollama.",
    model: `Model missing: run  ollama pull ${OLLAMA_MODEL}  once, then test again.`,
    http: "Ollama answered with an error or an unexpected format.",
    ratelimit: "Ollama is busy (429). Try again in a moment.",
    auth: "Ollama refused the request (401).",
    config: detail || "Settings incomplete.",
  })[kind] || "Connection test failed.";
}

// Runs one tiny embedding. Returns { ok, kind, message, dims? }. Never throws.
export async function testConnection(cfg, opts = {}) {
  try {
    const v = await embed("connection test", cfg, opts);
    return { ok: true, kind: "ok", dims: v.length, message: `Connected. Model ${activeModel(cfg)} answered (vector size ${v.length}).` };
  } catch (e) {
    const kind = e instanceof EmbedError ? e.kind : "http";
    return { ok: false, kind, message: testMessageFor(kind, cfg.provider, kind === "config" ? e.message : "") };
  }
}
