// Settings live in chrome.storage.local (survive service-worker restarts).
import { normalizeMode } from "./tracking.js";
export const DEFAULTS = { paused: false, excludeUser: [], trackingMode: "light", activeSession: null }; // trackingMode: "light" (default) | "research" | "off"; Pause maps to off

export async function getSettings() {
  const s = await chrome.storage.local.get(DEFAULTS);
  return {
    paused: !!s.paused,
    excludeUser: Array.isArray(s.excludeUser) ? s.excludeUser : [],
    trackingMode: normalizeMode(s.trackingMode),
    activeSession: s.activeSession && typeof s.activeSession.id === "string" ? { id: s.activeSession.id, name: String(s.activeSession.name || ""), type: s.activeSession.type === "study" ? "study" : "research" } : null,
  };
}

export async function setSettings(patch) {
  await chrome.storage.local.set(patch);
}

// ---- embedding provider config (the API key lives ONLY here, in chrome.storage.local)
const EMBED_DEFAULTS = { embedProvider: "ollama", embedBaseUrl: "", embedModel: "", embedApiKey: "" };

export async function getEmbedConfig() {
  const s = await chrome.storage.local.get(EMBED_DEFAULTS);
  return {
    provider: s.embedProvider === "api" ? "api" : "ollama",
    baseUrl: String(s.embedBaseUrl || ""),
    model: String(s.embedModel || ""),
    apiKey: String(s.embedApiKey || ""),
  };
}

// patch keys: provider, baseUrl, model, apiKey (only given keys are written)
export async function setEmbedConfig(patch) {
  const map = { provider: "embedProvider", baseUrl: "embedBaseUrl", model: "embedModel", apiKey: "embedApiKey" };
  const out = {};
  for (const [k, v] of Object.entries(patch)) if (map[k]) out[map[k]] = v;
  await chrome.storage.local.set(out);
}
