// Chat provider settings. The cloud key lives ONLY in chrome.storage.local (masked in the UI, never logged,
// never bundled, never exported). Cloud chat is OFF by default.
const DEFAULTS = { chatProvider: "ollama", chatBaseUrl: "", chatModel: "", chatApiKey: "" };

export async function getChatConfig() {
  const s = await chrome.storage.local.get(DEFAULTS);
  return {
    provider: s.chatProvider === "cloud" ? "cloud" : "ollama",
    baseUrl: String(s.chatBaseUrl || ""),
    model: String(s.chatModel || ""),
    apiKey: String(s.chatApiKey || ""),
  };
}

export async function setChatConfig(patch) {
  const map = { provider: "chatProvider", baseUrl: "chatBaseUrl", model: "chatModel", apiKey: "chatApiKey" };
  const out = {};
  for (const [k, v] of Object.entries(patch)) if (map[k]) out[map[k]] = v;
  await chrome.storage.local.set(out);
}

// Ask for access to a custom host at runtime (a no-op prompt when the manifest already grants it).
export async function ensureHost(baseUrl) {
  try {
    const u = new URL(baseUrl);
    const origin = `${u.protocol}//${u.hostname}/*`;
    if (await chrome.permissions.contains({ origins: [origin] })) return true;
    return await chrome.permissions.request({ origins: [origin] });
  } catch { return false; }
}

export async function setBusy(on) {
  try { await chrome.storage.local.set({ llmBusy: on ? Date.now() : 0 }); } catch {}
}
