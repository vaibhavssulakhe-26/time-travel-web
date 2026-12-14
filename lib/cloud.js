// Optional cloud sync over the Firebase REST APIs (no SDK). Pure builders plus a small client that takes an
// injected fetch, so every path can be tested without a network.
// Rules enforced here: nothing is sent before consent (+ sign-in for Firestore); only page METADATA is ever
// uploaded; tokens and passwords are never logged; the password is never stored.
import { isExcluded, isRestrictedUrl } from "./exclude.js";
import { domainOf } from "./search.js";
import { backoffMs } from "./indexq.js";
import { cleanUrl } from "./urlclean.js";
import { redactText } from "./redact.js";

export const CONSENT_VERSION = 1;
export const BATCH_MAX = 20;
export const MIN_PASSWORD = 10; // our own form asks for more than Firebase's minimum when creating an account
// Sign-in and sign-up failures are always reported with these generic texts: the server's reason (unknown email,
// wrong password, email already registered) is never shown, so the form cannot be used to find out who has an account.
export const GENERIC_SIGNIN_ERROR = "Email or password is not correct.";
export const GENERIC_SIGNUP_ERROR = "Could not create the account. Check the details, or try signing in.";
export const DELETE_BATCH = 100;
export const ENC_FIELD = "enc"; // optional extra field: true when url and title are encrypted (see lib/cryptofield.js)
export const PAGE_FIELDS = ["id", "url", "title", "domain", "visitedAt", "parentId", "parentConfidence", "navType", "tabId"];

const AUTH = "https://identitytoolkit.googleapis.com/v1/";
const TOKEN = "https://securetoken.googleapis.com/v1/token";
const FS = "https://firestore.googleapis.com/v1/";

export class CloudError extends Error {
  // kind: config | consent | signin | offline | auth | ratelimit | http | input
  constructor(kind, message, status = 0) { super(message || kind); this.name = "CloudError"; this.kind = kind; this.status = status; }
}

export const configReady = (cfg) => !!(cfg && typeof cfg.apiKey === "string" && cfg.apiKey && typeof cfg.projectId === "string" && cfg.projectId);

// ---------- Firestore typed values
export function encodeValue(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === "boolean") return { booleanValue: v };
  if (typeof v === "number") return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  return { stringValue: String(v) };
}
export function encodeFields(obj) {
  const f = {};
  for (const [k, v] of Object.entries(obj)) f[k] = encodeValue(v);
  return f;
}

// ---------- what may leave the browser
// Only these nine fields; snippet, screenshot, vectors, chats and keys are not even read.
export function pageDoc(node) {
  const num = (x) => (Number.isFinite(x) ? Math.round(x) : null);
  const s = (x) => (typeof x === "string" && x ? x : null);
  return {
    id: String(node.id),
    url: cleanUrl(String(node.url || "")),
    title: redactText(String(node.title || "")), // older stored titles are masked too, right before they leave the device
    domain: domainOf(node.url || ""),
    visitedAt: num(node.time),
    parentId: s(node.parentId),
    parentConfidence: s(node.parentConfidence),
    navType: s(node.navType),
    tabId: num(node.tabId),
  };
}

// Never queued: sample pages, restricted/internal pages, excluded domains, anything that is not http(s).
export function isSyncable(node, excludeUser = []) {
  if (!node || typeof node.id !== "string" || !node.id || typeof node.url !== "string") return false;
  if (node.sample === true) return false;
  if (isRestrictedUrl(node.url)) return false;
  if (isExcluded(node.url, excludeUser)) return false;
  return true;
}

function hash(str) {
  let h = 5381;
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}
// Changes whenever an uploaded field changes (edit, re-parent) or the account changes.
export const syncHash = (node, uid, mode = "plain") => hash(String(uid) + "|" + mode + "|" + JSON.stringify(pageDoc(node))); // mode "enc": a switch to or from encryption uploads everything again

// Nodes that still need an upload, oldest first. Each item: { node, hash }.
export function planPending(nodes, excludeUser, uid, mode = "plain") {
  const out = [];
  for (const n of nodes) {
    if (!isSyncable(n, excludeUser)) continue;
    const h = syncHash(n, uid, mode);
    if (!n.syncedAt || n.syncHash !== h) out.push({ node: n, hash: h });
  }
  return out.sort((a, b) => a.node.time - b.node.time || (a.node.id < b.node.id ? -1 : 1));
}
export function syncCounts(nodes, excludeUser, uid, mode = "plain") {
  let total = 0;
  for (const n of nodes) if (isSyncable(n, excludeUser)) total++;
  const pending = planPending(nodes, excludeUser, uid, mode).length;
  return { total, pending, synced: total - pending };
}
export const chunk = (list, n = BATCH_MAX) => { const o = []; for (let i = 0; i < list.length; i += n) o.push(list.slice(i, i + n)); return o; };

// ---------- request builders
const root = (projectId) => `projects/${encodeURIComponent(projectId)}/databases/(default)/documents`;
export const pageName = (projectId, uid, id) => `${root(projectId)}/users/${encodeURIComponent(uid)}/pages/${encodeURIComponent(id)}`; // the node id IS the document id
export const consentName = (projectId, uid) => `${root(projectId)}/users/${encodeURIComponent(uid)}/meta/consent`;

export function buildDocWrites(projectId, uid, docs) {
  return docs.map((d) => ({ update: { name: pageName(projectId, uid, d.id), fields: encodeFields(d) } }));
}
export function buildPageWrites(projectId, uid, nodes) { return buildDocWrites(projectId, uid, nodes.map(pageDoc)); }
export const commitUrl = (projectId) => `${FS}${root(projectId)}:commit`;
export function consentFields({ version, acceptedAt, syncEnabled }) {
  return encodeFields({ version, acceptedAt, syncEnabled: !!syncEnabled });
}

// Backoff for sync retries: 15 s doubling up to 10 minutes (same schedule as the embedding queue).
export const syncBackoffMs = (failures) => backoffMs(failures, "http");

// ---------- client
// store: { get(): Promise<{consent, auth, paused}>, set(patch): Promise<void> }  (chrome.storage.local in the extension)
export function createCloud({ fetchFn, config, store, now = () => Date.now() }) {
  const doFetch = fetchFn || (typeof fetch === "function" ? fetch.bind(globalThis) : null);

  async function send(url, opts) {
    if (!doFetch) throw new CloudError("offline", "no fetch");
    let res;
    try { res = await doFetch(url, opts); } catch { throw new CloudError("offline", "network unreachable"); }
    return res;
  }
  async function json(res) { try { return await res.json(); } catch { return {}; } }
  const fail = async (res) => {
    const body = await json(res);
    const code = body && body.error && (body.error.message || body.error.status) ? String(body.error.message || body.error.status).slice(0, 80) : "";
    const kind = res.status === 401 || res.status === 403 ? "auth" : res.status === 429 ? "ratelimit" : "http";
    return new CloudError(kind, code || `HTTP ${res.status}`, res.status);
  };

  const gate = async (needAuth) => {
    if (!configReady(config)) throw new CloudError("config", "Firebase config is empty");
    const st = await store.get();
    if (!st.consent || !st.consent.syncEnabled) throw new CloudError("consent", "consent not given");
    if (needAuth && !(st.auth && st.auth.idToken && st.auth.uid)) throw new CloudError("signin", "not signed in");
    return st;
  };
  const keyed = (u) => `${u}?key=${encodeURIComponent(config.apiKey)}`;
  const post = (url, body) => send(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

  async function saveSession(d) { // only these four fields are ever stored
    const auth = { idToken: d.idToken, refreshToken: d.refreshToken, uid: d.localId, email: d.email || "" };
    await store.set({ auth });
    return { uid: auth.uid, email: auth.email };
  }
  async function credentials(path, email, password, signup) {
    if (typeof email !== "string" || !email.includes("@")) throw new CloudError("input", "Enter a valid email address.");
    if (typeof password !== "string" || !password) throw new CloudError("input", "Enter your password.");
    if (signup && password.length < MIN_PASSWORD) throw new CloudError("input", `Use a password of at least ${MIN_PASSWORD} characters.`);
    await gate(false);
    const res = await post(keyed(AUTH + path), { email, password, returnSecureToken: true });
    if (!res.ok) {
      if (res.status === 429) throw new CloudError("ratelimit", "Too many attempts. Try again later.", 429);
      if (res.status >= 500) throw new CloudError("http", "The service is unavailable. Try again later.", res.status);
      throw new CloudError("auth", signup ? GENERIC_SIGNUP_ERROR : GENERIC_SIGNIN_ERROR, res.status); // generic whatever the real reason
    }
    return saveSession(await json(res));
  }
  const signUp = (email, password) => credentials("accounts:signUp", email, password, true);
  const signIn = (email, password) => credentials("accounts:signInWithPassword", email, password, false);

  async function signOut() { await store.set({ auth: null }); } // local only: no network call

  async function sendPasswordReset(email) {
    if (typeof email !== "string" || !email.includes("@")) throw new CloudError("input", "Enter your email");
    await gate(false);
    const res = await post(keyed(AUTH + "accounts:sendOobCode"), { requestType: "PASSWORD_RESET", email });
    if (res.status === 429) throw new CloudError("ratelimit", "Too many attempts. Try again later.", 429);
    if (res.status >= 500) throw new CloudError("http", "The service is unavailable. Try again later.", res.status);
    // any other answer (including "no such email") looks the same to the user
  }

  async function refresh() {
    const st = await gate(false);
    if (!(st.auth && st.auth.refreshToken)) throw new CloudError("signin", "not signed in");
    const res = await send(keyed(TOKEN), { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(st.auth.refreshToken)}` });
    if (!res.ok) { await store.set({ auth: null }); throw new CloudError("signin", "session expired", res.status); } // refresh token rejected: signed out
    const d = await json(res);
    await store.set({ auth: { idToken: d.id_token, refreshToken: d.refresh_token || st.auth.refreshToken, uid: d.user_id || st.auth.uid, email: st.auth.email } });
  }

  // Authorized request; one refresh and one retry on 401.
  async function authed(url, init) {
    let st = await gate(true);
    const go = () => send(url, { ...init, headers: { ...(init.headers || {}), Authorization: "Bearer " + st.auth.idToken } });
    let res = await go();
    if (res.status === 401) {
      await refresh();
      st = await gate(true);
      res = await go();
    }
    return res;
  }

  async function sendVerifyEmail() {
    let st = await gate(true);
    const go = () => post(keyed(AUTH + "accounts:sendOobCode"), { requestType: "VERIFY_EMAIL", idToken: st.auth.idToken });
    let res = await go();
    if (res.status === 401 || (res.status === 400 && (await json(res.clone())).error?.message === "INVALID_ID_TOKEN")) { await refresh(); st = await gate(true); res = await go(); } // one retry only
    if (!res.ok) throw await fail(res);
  }

  // Is the signed-in email verified? Asks the server (accounts:lookup); returns true, false or null when unknown.
  async function verificationStatus() {
    let st = await gate(true);
    const go = () => post(keyed(AUTH + "accounts:lookup"), { idToken: st.auth.idToken });
    let res = await go();
    if (res.status === 401 || res.status === 400) { await refresh(); st = await gate(true); res = await go(); }
    if (!res.ok) return null;
    const u = ((await json(res)).users || [])[0];
    return u ? u.emailVerified === true : null;
  }

  const commit = async (writes) => {
    const res = await authed(commitUrl(config.projectId), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ writes }) });
    if (!res.ok) throw await fail(res);
  };

  // Upload up to 20 nodes in one commit. Document id = node id, so repeating it never duplicates.
  // transform (optional, async): turns the plain document into the one that is sent (used for passphrase encryption).
  async function uploadPages(nodes, transform = null) {
    if (!nodes.length) return 0;
    if (nodes.length > BATCH_MAX) throw new CloudError("input", "batch too large");
    const st = await gate(true);
    const docs = [];
    for (const n of nodes) docs.push(transform ? await transform(pageDoc(n)) : pageDoc(n));
    await commit(buildDocWrites(config.projectId, st.auth.uid, docs));
    return nodes.length;
  }

  async function writeConsent() {
    const st = await gate(true);
    const c = st.consent;
    await commit([{ update: { name: consentName(config.projectId, st.auth.uid), fields: consentFields(c) } }]);
    await store.set({ consent: { ...c, remoteAt: now() } });
  }

  // Removes only users/{uid}/pages/* (never meta/consent). Returns the number of documents deleted.
  async function deleteCloudPages() {
    const st = await gate(true);
    let total = 0;
    for (let guard = 0; guard < 1000; guard++) {
      const res = await authed(`${FS}${root(config.projectId)}/users/${encodeURIComponent(st.auth.uid)}/pages?pageSize=${DELETE_BATCH}&mask.fieldPaths=id`, { method: "GET" });
      if (!res.ok) throw await fail(res);
      const names = ((await json(res)).documents || []).map((d) => d.name).filter(Boolean);
      if (!names.length) break;
      await commit(names.map((name) => ({ delete: name })));
      total += names.length;
    }
    return total;
  }

  return { signUp, signIn, signOut, sendPasswordReset, sendVerifyEmail, verificationStatus, refresh, uploadPages, writeConsent, deleteCloudPages };
}
