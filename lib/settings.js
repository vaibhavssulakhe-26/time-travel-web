// Settings live in chrome.storage.local (survive service-worker restarts).
export const DEFAULTS = { paused: false, excludeUser: [], theme: null }; // theme: null (follow system) | "dark" | "light"

export async function getSettings() {
  const s = await chrome.storage.local.get(DEFAULTS);
  return {
    paused: !!s.paused,
    excludeUser: Array.isArray(s.excludeUser) ? s.excludeUser : [],
    theme: s.theme === "dark" || s.theme === "light" ? s.theme : null,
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
