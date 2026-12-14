// Cloud sync runtime (service worker and dashboard). State lives in chrome.storage.local, never only in variables:
//   cloudConsent { version, acceptedAt, syncEnabled, remoteAt }   cloudAuth { idToken, refreshToken, uid, email }
//   cloudPaused (bool)   cloudState { failures, nextAt, kind, reason }   cloudStatus { state, text, lastSyncAt, ... }
// Nothing here logs tokens, URLs or titles. No Firebase call is made without consent AND sign-in (see lib/cloud.js).
import { FIREBASE_CONFIG } from "../firebase-config.js";
import { createCloud, configReady, planPending, syncCounts, chunk, CloudError, CONSENT_VERSION, BATCH_MAX, syncBackoffMs } from "./cloud.js";
import { sealPageDoc, makeCheck, verifyCheck, checkPassphrase } from "./cryptofield.js";
import { getAllNodes, markSynced, clearSyncMarks } from "./db.js";
import { getSettings } from "./settings.js";

let timer = null;
// The passphrase lives only in this variable, in the page that unlocked it (the dashboard). It is never written anywhere.
let passphrase = null;

export const chromeStore = {
  async get() {
    const s = await chrome.storage.local.get({ cloudConsent: null, cloudAuth: null, cloudPaused: false });
    return { consent: s.cloudConsent, auth: s.cloudAuth, paused: !!s.cloudPaused };
  },
  async set(patch) {
    const m = { consent: "cloudConsent", auth: "cloudAuth", paused: "cloudPaused" };
    const out = {}, drop = [];
    for (const [k, v] of Object.entries(patch)) { if (!m[k]) continue; if (v === null) drop.push(m[k]); else out[m[k]] = v; }
    if (Object.keys(out).length) await chrome.storage.local.set(out);
    if (drop.length) await chrome.storage.local.remove(drop);
  },
};

export const cloud = () => createCloud({ config: FIREBASE_CONFIG, store: chromeStore });
export const cloudAvailable = () => configReady(FIREBASE_CONFIG);

async function publish(state, text, extra = {}) {
  try {
    const { cloudStatus } = await chrome.storage.local.get("cloudStatus");
    await chrome.storage.local.set({ cloudStatus: { lastSyncAt: cloudStatus && cloudStatus.lastSyncAt, ...extra, state, text, at: Date.now() } });
  } catch {}
}
function schedule(ms) {
  clearTimeout(timer);
  timer = setTimeout(() => kickSync().catch(() => {}), Math.max(1000, ms));
}

async function run() {
  if (!cloudAvailable()) return publish("off", "Not configured (firebase-config.js is empty)");
  const st = await chromeStore.get();
  if (!st.consent || !st.consent.syncEnabled) return publish("off", "Off");
  if (!st.auth) return publish("signedout", "Signed out");
  if (st.paused) return publish("paused", "Paused");
  if (typeof navigator !== "undefined" && navigator.onLine === false) return publish("paused", "Paused: offline");
  const { cloudEnc } = await chrome.storage.local.get("cloudEnc");
  const encOn = !!(cloudEnc && cloudEnc.on);
  if (encOn && !passphrase) return publish("paused", "Locked: encrypted sync runs while the dashboard is open and unlocked (Settings > Cloud sync)");
  const mode = encOn ? "enc" : "plain";
  const c = cloud();
  let { cloudState } = await chrome.storage.local.get("cloudState");
  let state = { failures: 0, nextAt: 0, kind: null, reason: "", ...(cloudState || {}) };
  while (true) {
    const cur = await chromeStore.get();
    if (!cur.consent || !cur.consent.syncEnabled || !cur.auth || cur.paused) return run(); // state changed meanwhile: re-evaluate once
    const { cloudEnc: nowEnc } = await chrome.storage.local.get("cloudEnc"); // encryption switched on/off while uploading: restart in the right mode
    if (!!(nowEnc && nowEnc.on) !== encOn || (encOn && !passphrase)) return run();
    if (state.nextAt > Date.now()) { schedule(state.nextAt - Date.now()); return publish("error", `Retrying later: ${state.reason}`, { retryAt: state.nextAt }); }
    try {
      if (!cur.consent.remoteAt) await c.writeConsent();
      const settings = await getSettings();
      const nodes = await getAllNodes();
      const uid = cur.auth.uid;
      const pending = planPending(nodes, settings.excludeUser, uid, mode);
      const counts = syncCounts(nodes, settings.excludeUser, uid, mode);
      if (!pending.length) return publish("idle", "Up to date", { ...counts, lastSyncAt: await lastSync() });
      await publish("syncing", "Syncing", counts);
      const batch = chunk(pending, BATCH_MAX)[0];
      await c.uploadPages(batch.map((x) => x.node), encOn ? (d) => sealPageDoc(passphrase, d) : null);
      const at = Date.now();
      await markSynced(batch.map((x) => ({ id: x.node.id, syncedAt: at, syncHash: x.hash })));
      await chrome.storage.local.set({ cloudState: { failures: 0, nextAt: 0, kind: null, reason: "" } });
      state = { failures: 0, nextAt: 0, kind: null, reason: "" };
      await publish("syncing", "Syncing", { ...counts, pending: counts.pending - batch.length, synced: counts.synced + batch.length, lastSyncAt: at });
    } catch (e) {
      const kind = e instanceof CloudError ? e.kind : "http";
      if (kind === "signin") return publish("signedout", "Signed out (session expired)");
      if (kind === "consent" || kind === "config") return publish("off", "Off");
      const failures = state.failures + 1;
      state = { failures, kind, reason: kind === "offline" ? "offline" : kind === "auth" ? "not allowed (check Firestore rules)" : kind === "ratelimit" ? "rate limited" : "server error", nextAt: Date.now() + syncBackoffMs(failures) };
      await chrome.storage.local.set({ cloudState: state });
    }
  }
}
async function lastSync() { const { cloudStatus } = await chrome.storage.local.get("cloudStatus"); return cloudStatus && cloudStatus.lastSyncAt; }

// Start (or no-op if another context is already running) the sync loop.
export async function kickSync() {
  clearTimeout(timer);
  if (!navigator.locks) return run();
  return navigator.locks.request("ttw-cloudsync", { ifAvailable: true }, (lock) => (lock ? run() : undefined));
}

// ---- actions used by the Settings panel
export async function acceptConsent() {
  await chromeStore.set({ consent: { version: CONSENT_VERSION, acceptedAt: Date.now(), syncEnabled: true, remoteAt: null } }); // local only; no network
}
export async function disconnect() { // sign out + forget consent; local pages stay
  await chromeStore.set({ auth: null, consent: null, paused: null });
  passphrase = null;
  await chrome.storage.local.remove(["cloudState", "cloudStatus", "cloudEnc"]);
  await clearSyncMarks();
}
export async function deleteMyCloudData() {
  const n = await cloud().deleteCloudPages();
  await chromeStore.set({ paused: true }); // otherwise the queue would upload everything again at once
  await clearSyncMarks();
  return n;
}
// ---- optional passphrase encryption (url and title). Only a small encrypted check value is stored, never the passphrase.
export async function enableEncryption(pass) {
  checkPassphrase(pass);
  const check = await makeCheck(pass);
  await chrome.storage.local.set({ cloudEnc: { on: true, check } });
  passphrase = pass;
  kickSync().catch(() => {});
}
export async function unlockEncryption(pass) {
  const { cloudEnc } = await chrome.storage.local.get("cloudEnc");
  if (!cloudEnc || !cloudEnc.on) return false;
  if (!(await verifyCheck(pass, cloudEnc.check))) return false;
  passphrase = pass;
  kickSync().catch(() => {});
  return true;
}
export async function disableEncryption() { // pages upload again as plain metadata (same document ids, so no duplicates)
  passphrase = null;
  await chrome.storage.local.remove("cloudEnc");
  kickSync().catch(() => {});
}
export const encryptionState = async () => { const { cloudEnc } = await chrome.storage.local.get("cloudEnc"); return { on: !!(cloudEnc && cloudEnc.on), unlocked: !!passphrase }; };

export async function setPaused(on) { await chromeStore.set({ paused: !!on }); if (!on) kickSync().catch(() => {}); }
