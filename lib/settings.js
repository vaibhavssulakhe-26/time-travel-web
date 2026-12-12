// Settings live in chrome.storage.local (survive service-worker restarts).
export const DEFAULTS = { paused: false, excludeUser: [] };

export async function getSettings() {
  const s = await chrome.storage.local.get(DEFAULTS);
  return { paused: !!s.paused, excludeUser: Array.isArray(s.excludeUser) ? s.excludeUser : [] };
}

export async function setSettings(patch) {
  await chrome.storage.local.set(patch);
}
