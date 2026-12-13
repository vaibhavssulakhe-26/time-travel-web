// Runtime side of diagnostics (service worker and dashboard share chrome.storage.local.diag).
import { makeEvent, pushEvent } from "./diag.js";

let chain = Promise.resolve();

export function logEvent(kind, message) {
  const ev = makeEvent(kind, message);
  chain = chain.then(async () => {
    const { diag } = await chrome.storage.local.get("diag");
    await chrome.storage.local.set({ diag: pushEvent(diag, ev) });
  }).catch(() => {});
  return chain;
}

export async function readEvents() {
  const { diag } = await chrome.storage.local.get("diag");
  return Array.isArray(diag) ? diag : [];
}

export async function clearEvents() {
  await chrome.storage.local.set({ diag: [] });
}

// Describe an unknown thrown value without leaking details.
export function errText(e) {
  return e && e.message ? String(e.message) : String(e);
}
