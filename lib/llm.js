// Chat provider layer: local Ollama (/api/chat, NDJSON) and an optional OpenAI-compatible
// /chat/completions endpoint (SSE). Pure request builders and stream parsers, plus one
// runner that takes an injectable fetch so tests can mock the network.
// The model has no tools and takes no actions; it only returns text.
// Nothing here logs page text or keys.
export const OLLAMA_BASE = "http://127.0.0.1:11434";
export const DEFAULT_MODEL = "llama3.2:3b";
export const FIRST_TOKEN_MS = 60000;
export const OLLAMA_OPTIONS = { num_ctx: 3072, num_predict: 350, temperature: 0.2 };
export const KEEP_ALIVE = "2m";
export const SUGGESTED_CLOUD = [
  { name: "Groq", base: "https://api.groq.com/openai/v1" },
  { name: "OpenRouter", base: "https://openrouter.ai/api/v1" },
];

export class LlmError extends Error {
  constructor(kind, message, status = 0) {
    super(message);
    this.kind = kind; // config | offline | blocked | model | auth | ratelimit | timeout | aborted | http | parse
    this.status = status;
  }
}

export const normalizeBase = (u) => String(u || "").trim().replace(/\/+$/, "");

// Returns an error string or null. Plain http only for localhost.
export function validateCloudConfig(cfg) {
  const base = normalizeBase(cfg && cfg.baseUrl);
  if (!base) return "Base URL is required.";
  let u;
  try { u = new URL(base); } catch { return "Base URL is not a valid URL."; }
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname);
  if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) return "Base URL must use https:// (plain http only for localhost).";
  if (u.username || u.password) return "Do not put credentials in the Base URL.";
  if (!String((cfg && cfg.model) || "").trim()) return "Model is required.";
  if (!String((cfg && cfg.apiKey) || "").trim()) return "API key is required.";
  return null;
}

// Pick the chat model from the /api/tags body. Prefers the default, then any model that is not an
// embedding model, then simply the first one. Returns null when none is installed.
export function chooseModel(tags, preferred = DEFAULT_MODEL) {
  const names = ((tags && tags.models) || []).map((m) => String((m && (m.name || m.model)) || "")).filter(Boolean);
  if (!names.length) return null;
  const base = preferred.split(":")[0];
  return names.find((n) => n === preferred)
    || names.find((n) => n.startsWith(preferred))
    || names.find((n) => n === base || n.startsWith(base + ":"))
    || names.find((n) => !/embed/i.test(n))
    || names[0];
}

// ---------- request builders (pure)
// cfg: { provider: "ollama"|"cloud", model, baseUrl?, apiKey? }
export function buildChatRequest(cfg, messages, { stream = true } = {}) {
  if (cfg.provider === "cloud") {
    return {
      url: normalizeBase(cfg.baseUrl) + "/chat/completions",
      init: {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + cfg.apiKey },
        body: JSON.stringify({ model: cfg.model, messages, stream, temperature: OLLAMA_OPTIONS.temperature, max_tokens: OLLAMA_OPTIONS.num_predict }),
      },
    };
  }
  return {
    url: OLLAMA_BASE + "/api/chat",
    init: {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: cfg.model, messages, stream, keep_alive: KEEP_ALIVE, options: { ...OLLAMA_OPTIONS } }),
    },
  };
}

export function buildTagsRequest() { return { url: OLLAMA_BASE + "/api/tags", init: { method: "GET" } }; }
export function buildModelsRequest(cfg) {
  return { url: normalizeBase(cfg.baseUrl) + "/models", init: { method: "GET", headers: { Authorization: "Bearer " + cfg.apiKey } } };
}

// ---------- stream parsers (pure, incremental). push(chunkString) -> events.
// events: { type: "delta", text } | { type: "done" } | { type: "error", message }
function lineSplitter() {
  let buf = "";
  return (chunk, flush = false) => {
    buf += chunk;
    const parts = buf.split(/\r?\n/);
    buf = flush ? "" : parts.pop();
    return flush ? parts.concat(buf ? [buf] : []) : parts;
  };
}

export function createNdjsonParser() {
  const split = lineSplitter();
  const handle = (line, out) => {
    line = line.trim();
    if (!line) return;
    let o;
    try { o = JSON.parse(line); } catch { out.push({ type: "error", message: "unreadable stream line" }); return; }
    if (o.error) { out.push({ type: "error", message: String(o.error) }); return; }
    const t = o.message && typeof o.message.content === "string" ? o.message.content : "";
    if (t) out.push({ type: "delta", text: t });
    if (o.done) out.push({ type: "done" });
  };
  return {
    push(chunk) { const out = []; for (const l of split(chunk)) handle(l, out); return out; },
    end() { const out = []; for (const l of split("", true)) handle(l, out); return out; },
  };
}

export function createSseParser() {
  const split = lineSplitter();
  const handle = (line, out) => {
    line = line.trim();
    if (!line || line.startsWith(":") || !line.startsWith("data:")) return;
    const data = line.slice(5).trim();
    if (data === "[DONE]") { out.push({ type: "done" }); return; }
    let o;
    try { o = JSON.parse(data); } catch { out.push({ type: "error", message: "unreadable stream line" }); return; }
    if (o.error) { out.push({ type: "error", message: String(o.error.message || o.error) }); return; }
    const c = o.choices && o.choices[0];
    const t = c && c.delta && typeof c.delta.content === "string" ? c.delta.content : "";
    if (t) out.push({ type: "delta", text: t });
  };
  return {
    push(chunk) { const out = []; for (const l of split(chunk)) handle(l, out); return out; },
    end() { const out = []; for (const l of split("", true)) handle(l, out); return out; },
  };
}

// Whole (non-stream) response body -> text, or null.
export function parseFullResponse(provider, data) {
  if (!data || typeof data !== "object") return null;
  if (provider === "cloud") {
    const m = data.choices && data.choices[0] && data.choices[0].message;
    return m && typeof m.content === "string" ? m.content : null;
  }
  return data.message && typeof data.message.content === "string" ? data.message.content : null;
}

export function classifyStatus(status) {
  if (status === 401 || status === 403) return "auth";
  if (status === 404) return "model";
  if (status === 429) return "ratelimit";
  return "http";
}

export function messageFor(kind, provider = "ollama", model = "") {
  const cloud = provider === "cloud";
  const m = {
    config: "The chat model is not set up.",
    offline: cloud ? "Could not reach the chat provider. Check the base URL and your connection." : NO_MODEL_FIX,
    blocked: cloud ? "The chat provider blocked the request." : "Ollama refused the request. Start it with OLLAMA_ORIGINS=chrome-extension://* ollama serve, then try again.",
    model: cloud ? "The provider does not know this model or URL. Check the model name and base URL." : `The chat model${model ? " " + model : ""} is not installed. Run: ollama pull ${DEFAULT_MODEL}`,
    auth: "The provider rejected the API key.",
    ratelimit: "The provider is rate limiting requests. Wait a moment and try again.",
    timeout: "No answer started within 60 seconds. The model may still be loading; try again.",
    aborted: "Stopped.",
    http: "The chat provider returned an error.",
    parse: "The reply could not be read.",
  };
  return m[kind] || m.http;
}
export const NO_MODEL_FIX = `No chat model is reachable. Fix: 1) install Ollama, 2) run: ollama pull ${DEFAULT_MODEL}, 3) if the extension is blocked, start Ollama with OLLAMA_ORIGINS=chrome-extension://* (for example: OLLAMA_ORIGINS=chrome-extension://* ollama serve).`;

// ---------- runner
// opts: { fetchFn, signal, onDelta(text), firstTokenMs }
// Streams first; if the stream cannot be used (no body, parse failure before any text) retries once
// without streaming. Resolves to the full text. Throws LlmError.
export async function chatComplete(cfg, messages, opts = {}) {
  const fetchFn = opts.fetchFn || globalThis.fetch.bind(globalThis);
  const onDelta = opts.onDelta || (() => {});
  const first = opts.firstTokenMs || FIRST_TOKEN_MS;
  const provider = cfg.provider === "cloud" ? "cloud" : "ollama";
  if (provider === "cloud") { const bad = validateCloudConfig(cfg); if (bad) throw new LlmError("config", bad); }
  else if (!cfg.model) throw new LlmError("model", messageFor("model", "ollama"));

  const attempt = async (stream) => {
    const ctl = new AbortController();
    let timedOut = false, gotFirst = false;
    const onAbort = () => ctl.abort();
    if (opts.signal) { if (opts.signal.aborted) throw new LlmError("aborted", messageFor("aborted")); opts.signal.addEventListener("abort", onAbort, { once: true }); }
    const timer = setTimeout(() => { timedOut = true; ctl.abort(); }, first);
    const clear = () => clearTimeout(timer);
    try {
      const req = buildChatRequest(cfg, messages, { stream });
      let res;
      try { res = await fetchFn(req.url, { ...req.init, signal: ctl.signal }); }
      catch (e) { throw mapFetchError(e, timedOut, opts.signal, provider); }
      if (!res.ok) throw new LlmError(classifyStatus(res.status), messageFor(classifyStatus(res.status), provider, cfg.model), res.status);
      if (!stream || !res.body || !res.body.getReader) {
        let data;
        try { data = await res.json(); } catch { throw new LlmError("parse", messageFor("parse")); }
        const text = parseFullResponse(provider, data);
        if (text === null) throw new LlmError("parse", messageFor("parse"));
        clear(); if (text) onDelta(text);
        return text;
      }
      const parser = provider === "cloud" ? createSseParser() : createNdjsonParser();
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let text = "", done = false;
      const apply = (events) => {
        for (const ev of events) {
          if (ev.type === "delta") { if (!gotFirst) { gotFirst = true; clear(); } text += ev.text; onDelta(ev.text); }
          else if (ev.type === "done") done = true;
          else if (ev.type === "error") { if (!text) throw new LlmError("parse", messageFor("parse")); done = true; }
        }
      };
      try {
        while (!done) {
          const { value, done: eof } = await reader.read();
          if (eof) break;
          apply(parser.push(dec.decode(value, { stream: true })));
        }
        apply(parser.end());
      } catch (e) {
        if (e instanceof LlmError) throw e;
        throw mapFetchError(e, timedOut, opts.signal, provider);
      }
      try { reader.cancel(); } catch {}
      return text;
    } finally {
      clear();
      if (opts.signal) opts.signal.removeEventListener("abort", onAbort);
    }
  };

  try { return await attempt(true); }
  catch (e) {
    // Only a stream that failed to parse is retried without streaming; real errors surface as they are.
    if (e instanceof LlmError && e.kind === "parse") return attempt(false);
    throw e;
  }
}

function mapFetchError(e, timedOut, signal, provider) {
  if (e instanceof LlmError) return e;
  if (signal && signal.aborted) return new LlmError("aborted", messageFor("aborted"));
  if (timedOut) return new LlmError("timeout", messageFor("timeout"));
  return new LlmError("offline", messageFor("offline", provider));
}

// Check the local chat model. Returns { ok, model, kind, message }.
export async function checkOllamaChat(opts = {}) {
  const fetchFn = opts.fetchFn || globalThis.fetch.bind(globalThis);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), opts.timeoutMs || 5000);
  try {
    const req = buildTagsRequest();
    const res = await fetchFn(req.url, { ...req.init, signal: ctl.signal });
    if (!res.ok) return { ok: false, kind: res.status === 403 ? "blocked" : "http", message: messageFor(res.status === 403 ? "blocked" : "http", "ollama") };
    const model = chooseModel(await res.json(), opts.preferred);
    if (!model) return { ok: false, kind: "model", message: NO_MODEL_FIX };
    return { ok: true, model, message: `Ollama reachable, chat model ${model}.` };
  } catch {
    return { ok: false, kind: "offline", message: NO_MODEL_FIX };
  } finally { clearTimeout(timer); }
}

// Check a cloud key with GET {base}/models. 401/403 => invalid key.
export async function checkCloudKey(cfg, opts = {}) {
  const bad = validateCloudConfig(cfg);
  if (bad) return { ok: false, kind: "config", message: bad };
  const fetchFn = opts.fetchFn || globalThis.fetch.bind(globalThis);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), opts.timeoutMs || 10000);
  try {
    const req = buildModelsRequest(cfg);
    const res = await fetchFn(req.url, { ...req.init, signal: ctl.signal });
    if (res.ok) return { ok: true, message: "The provider accepted the key." };
    const kind = classifyStatus(res.status);
    // some providers have no /models route: a 404 here says nothing about the key
    if (res.status === 404) return { ok: true, message: "The provider has no model list; the key could not be checked." };
    return { ok: false, kind, message: messageFor(kind, "cloud") };
  } catch {
    return { ok: false, kind: "offline", message: messageFor("offline", "cloud") };
  } finally { clearTimeout(timer); }
}
