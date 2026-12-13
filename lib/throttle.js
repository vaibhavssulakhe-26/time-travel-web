// Per-tab screenshot throttle. The map (tabId -> last capture ms) is kept in
// chrome.storage.session by the caller so it survives service-worker restarts.
export const SHOT_GAP_MS = 2000;

export function canCapture(map, tabId, now, gap = SHOT_GAP_MS) {
  const last = map && map[tabId];
  return !last || now - last >= gap || now < last;
}

export function markCapture(map, tabId, now, keep = 200) {
  const out = { ...(map || {}), [tabId]: now };
  const keys = Object.keys(out);
  if (keys.length > keep) {
    keys.sort((a, b) => out[a] - out[b]).slice(0, keys.length - keep).forEach((k) => delete out[k]);
  }
  return out;
}
