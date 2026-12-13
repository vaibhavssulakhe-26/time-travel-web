// One embed(text, cfg) function behind two providers:
//   "ollama": local Ollama at 127.0.0.1:11434 (default)
//   "api":    user's own OpenAI-compatible endpoint, POST {base}/embeddings
// The API key is read from chrome.storage.local by the caller and only ever
// appears in the Authorization header built by buildRequest(). It is never
// logged, never stored with vectors and never part of an error message.
import { EMBED_MAX_CHARS } from "./search.js";

export const OLLAMA_URL = "http://127.0.0.1:11434";
export const OLLAMA_MODEL = "nomic-embed-text";
const TIMEOUT_MS = 60000; // the first local call may load the model

export class EmbedError extends Error {
  constructor(kind, message, status = 0) {
    super(message);
    this.kind = kind; // config | offline | blocked | auth | ratelimit | model | http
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
      auth: "The provider rejected the API key (401/403). Check the key in AI search settings. Using keyword search.",
      ratelimit: "The provider is rate-limiting requests (429). Indexing is paused and will retry later. Using keyword search.",
      model: "Model or endpoint not found at the provider (404). Check the base URL and model name. Using keyword search.",
      http: "The AI provider returned an error. Using keyword search.",
    })[kind] || "AI provider error. Using keyword search.";
  }
  return ({
    offline: "AI search offline, using keyword search",
    blocked: "Ollama is blocking the extension. Set OLLAMA_ORIGINS for chrome-extension://* and restart Ollama.",
    model: `Embedding model "${OLLAMA_MODEL}" not found in Ollama (install it once with: ollama pull ${OLLAMA_MODEL}). Using keyword search.`,
    http: "Ollama returned an error. Using keyword search.",
    ratelimit: "Ollama is busy (429). Using keyword search.",
    auth: "Ollama refused the request (401). Using keyword search.",
  })[kind] || "AI search error. Using keyword search.";
}

// One text per call. Returns Float32Array.
export async function embed(text, cfg) {
  if (cfg.provider === "api") {
    const bad = validateApiConfig(cfg);
    if (bad) throw new EmbedError("config", bad);
  }
  const req = buildRequest(cfg, text);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  let res;
  try {
    res = await fetch(req.url, { method: "POST", headers: req.headers, body: req.body, signal: ctl.signal });
  } catch (e) {
    throw new EmbedError("offline", "network error"); // never echo details that could include request data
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
