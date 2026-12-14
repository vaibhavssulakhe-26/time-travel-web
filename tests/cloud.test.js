import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  createCloud, CloudError, pageDoc, PAGE_FIELDS, isSyncable, planPending, syncCounts, syncHash, chunk, BATCH_MAX,
  encodeValue, encodeFields, pageName, buildPageWrites, syncBackoffMs, configReady, CONSENT_VERSION,
} from "../lib/cloud.js";

const CFG = { apiKey: "test-key", projectId: "test-proj" };
const node = (o = {}) => ({
  id: "n1", url: "https://example.com/a?q=1", title: "Title", time: 1700000000000, snippet: "SECRET SNIPPET", parentId: "p0",
  parentConfidence: "confirmed", navType: "link", tabId: 7, hasShot: true, shotStatus: "captured", sample: false,
  vec: [1, 2], chat: "x", apiKey: "k", embedApiKey: "k2", ...o,
});
const memStore = (init = {}) => {
  let st = { consent: null, auth: null, paused: false, ...init };
  return { get: async () => ({ ...st }), set: async (p) => { st = { ...st, ...p }; }, peek: () => st };
};
const ok = (body = {}, status = 200) => ({ ok: status < 400, status, json: async () => body, clone() { return this; } });
const consented = { version: 1, acceptedAt: 1, syncEnabled: true, remoteAt: 5 };
const authed = { idToken: "ID1", refreshToken: "RT1", uid: "uid1", email: "a@b.co" };

test("cloud document has only the nine allowed fields and never snippet, screenshot, vectors, chats or keys", () => {
  const d = pageDoc(node());
  assert.deepEqual(Object.keys(d).sort(), [...PAGE_FIELDS].sort());
  const body = JSON.stringify(buildPageWrites("p", "u", [node()]));
  for (const bad of ["SECRET SNIPPET", "snippet", "hasShot", "shotStatus", "vec", "chat", "apiKey", "embedApiKey", "blob"]) assert.ok(!body.includes(bad), bad);
  assert.equal(d.domain, "example.com");
  assert.equal(d.visitedAt, 1700000000000);
  // old nodes without the new fields still produce a valid doc
  const old = pageDoc({ id: "o", url: "https://a.com/", title: "t", time: 5 });
  assert.equal(old.parentConfidence, null); assert.equal(old.tabId, null);
});

test("Firestore typed value encoding", () => {
  assert.deepEqual(encodeValue("x"), { stringValue: "x" });
  assert.deepEqual(encodeValue(42), { integerValue: "42" });
  assert.deepEqual(encodeValue(null), { nullValue: null });
  assert.deepEqual(encodeValue(undefined), { nullValue: null });
  assert.deepEqual(encodeValue(true), { booleanValue: true });
  assert.deepEqual(encodeValue(1.5), { doubleValue: 1.5 });
  const f = encodeFields(pageDoc(node({ parentId: null })));
  assert.deepEqual(f.parentId, { nullValue: null });
  assert.deepEqual(f.tabId, { integerValue: "7" });
  assert.deepEqual(f.url, { stringValue: "https://example.com/a?q=1" });
});

test("document id is the node id: idempotent, no duplicates", () => {
  const a = buildPageWrites("proj", "uid", [node()]);
  const b = buildPageWrites("proj", "uid", [node()]);
  assert.deepEqual(a, b);
  assert.equal(a[0].update.name, "projects/proj/databases/(default)/documents/users/uid/pages/n1");
  assert.equal(pageName("p", "u", "a/b"), "projects/p/databases/(default)/documents/users/u/pages/a%2Fb");
});

test("sample, excluded, restricted pages are never queued", () => {
  const nodes = [node({ id: "ok" }), node({ id: "s", sample: true }), node({ id: "x", url: "https://secret.org/p" }), node({ id: "b", url: "https://mybank.com/a" }), node({ id: "c", url: "chrome://settings" }), node({ id: "f", url: "file:///etc/passwd" })];
  const ids = planPending(nodes, ["secret.org"], "u").map((p) => p.node.id);
  assert.deepEqual(ids, ["ok"]);
  assert.equal(isSyncable(node({ sample: true }), []), false);
  assert.deepEqual(syncCounts(nodes, ["secret.org"], "u"), { total: 1, pending: 1, synced: 0 });
});

test("pending: synced nodes are skipped; edits, re-parenting and a new account re-upload", () => {
  const n = node();
  const h = syncHash(n, "u");
  assert.equal(planPending([{ ...n, syncedAt: 9, syncHash: h }], [], "u").length, 0);
  assert.equal(planPending([{ ...n, title: "Edited", syncedAt: 9, syncHash: h }], [], "u").length, 1);
  assert.equal(planPending([{ ...n, parentId: "other", syncedAt: 9, syncHash: h }], [], "u").length, 1);
  assert.equal(planPending([{ ...n, syncedAt: 9, syncHash: h }], [], "u2").length, 1);
  assert.equal(planPending([{ ...n, snippet: "changed text", syncedAt: 9, syncHash: h }], [], "u").length, 0); // snippet is not uploaded
});

test("batches are at most 20", () => {
  const list = Array.from({ length: 45 }, (_, i) => i);
  assert.deepEqual(chunk(list, BATCH_MAX).map((c) => c.length), [20, 20, 5]);
});

test("backoff schedule: 15 s doubling up to 10 minutes", () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8, 12].map(syncBackoffMs), [15000, 30000, 60000, 120000, 240000, 480000, 600000, 600000, 600000]);
});

test("no consent: fetch is called zero times for every operation", async () => {
  let calls = 0;
  const fetchFn = async () => { calls++; return ok(); };
  const c = createCloud({ fetchFn, config: CFG, store: memStore() });
  for (const f of [() => c.signUp("a@b.co", "secret1secret"), () => c.signIn("a@b.co", "secret1"), () => c.sendPasswordReset("a@b.co"), () => c.uploadPages([node()]), () => c.writeConsent(), () => c.deleteCloudPages(), () => c.refresh(), () => c.sendVerifyEmail()]) {
    await assert.rejects(f, (e) => e instanceof CloudError && ["consent", "signin"].includes(e.kind));
  }
  assert.equal(calls, 0);
});

test("consent but no sign-in: Firestore and token calls make zero requests", async () => {
  let calls = 0;
  const c = createCloud({ fetchFn: async () => { calls++; return ok(); }, config: CFG, store: memStore({ consent: consented }) });
  await assert.rejects(() => c.uploadPages([node()]), (e) => e.kind === "signin");
  await assert.rejects(() => c.deleteCloudPages(), (e) => e.kind === "signin");
  await assert.rejects(() => c.refresh(), (e) => e.kind === "signin");
  assert.equal(calls, 0);
});

test("empty config: nothing is ever sent", async () => {
  let calls = 0;
  assert.equal(configReady({ apiKey: "", projectId: "" }), false);
  const c = createCloud({ fetchFn: async () => { calls++; return ok(); }, config: { apiKey: "", projectId: "" }, store: memStore({ consent: consented, auth: authed }) });
  await assert.rejects(() => c.signIn("a@b.co", "secret1"), (e) => e.kind === "config");
  await assert.rejects(() => c.uploadPages([node()]), (e) => e.kind === "config");
  assert.equal(calls, 0);
  const cfg = readFileSync(new URL("../firebase-config.js", import.meta.url), "utf8");
  assert.match(cfg, /apiKey: ""/); assert.match(cfg, /projectId: ""/);
});

test("sign up / sign in store only idToken, refreshToken, uid, email; never the password", async () => {
  const seen = [];
  const store = memStore({ consent: consented });
  const fetchFn = async (url, init) => { seen.push({ url, init }); return ok({ idToken: "ID", refreshToken: "RT", localId: "U", email: "a@b.co", expiresIn: "3600", extra: "no" }); };
  const c = createCloud({ fetchFn, config: CFG, store });
  await c.signUp("a@b.co", "hunter2222!22!");
  assert.match(seen[0].url, /^https:\/\/identitytoolkit\.googleapis\.com\/v1\/accounts:signUp\?key=test-key$/);
  await c.signIn("a@b.co", "hunter2222!22!");
  assert.match(seen[1].url, /accounts:signInWithPassword/);
  assert.deepEqual(store.peek().auth, { idToken: "ID", refreshToken: "RT", uid: "U", email: "a@b.co" });
  assert.ok(!JSON.stringify(store.peek()).includes("hunter2222!22!"));
  await assert.rejects(() => c.signIn("bad", "x"), (e) => e.kind === "input");
});

test("upload sends a commit with Bearer token and the typed fields", async () => {
  const seen = [];
  const store = memStore({ consent: consented, auth: authed });
  const c = createCloud({ fetchFn: async (u, i) => { seen.push({ u, i }); return ok({}); }, config: CFG, store });
  assert.equal(await c.uploadPages([node(), node({ id: "n2" })]), 2);
  assert.equal(seen[0].u, "https://firestore.googleapis.com/v1/projects/test-proj/databases/(default)/documents:commit");
  assert.equal(seen[0].i.headers.Authorization, "Bearer ID1");
  const body = JSON.parse(seen[0].i.body);
  assert.equal(body.writes.length, 2);
  assert.ok(body.writes[0].update.fields.url.stringValue);
  await assert.rejects(() => c.uploadPages(Array.from({ length: 21 }, (_, i) => node({ id: "x" + i }))), (e) => e.kind === "input");
});

test("a 401 refreshes the token once and retries; the new tokens are stored", async () => {
  const log = [];
  const store = memStore({ consent: consented, auth: authed });
  const fetchFn = async (url, init) => {
    log.push(url.includes("securetoken") ? "refresh" : "commit:" + init.headers.Authorization);
    if (url.includes("securetoken")) return ok({ id_token: "ID2", refresh_token: "RT2", user_id: "uid1" });
    return log.filter((x) => x.startsWith("commit")).length === 1 ? ok({ error: { status: "UNAUTHENTICATED" } }, 401) : ok({});
  };
  const c = createCloud({ fetchFn, config: CFG, store });
  assert.equal(await c.uploadPages([node()]), 1);
  assert.deepEqual(log, ["commit:Bearer ID1", "refresh", "commit:Bearer ID2"]);
  assert.equal(store.peek().auth.idToken, "ID2");
  assert.equal(store.peek().auth.refreshToken, "RT2");
});

test("401 twice or a rejected refresh token ends signed out (no loop)", async () => {
  const store = memStore({ consent: consented, auth: authed });
  let n = 0;
  const c = createCloud({ fetchFn: async (u) => { n++; return u.includes("securetoken") ? ok({}, 400) : ok({}, 401); }, config: CFG, store });
  await assert.rejects(() => c.uploadPages([node()]), (e) => e.kind === "signin");
  assert.equal(store.peek().auth, null);
  assert.equal(n, 2);
  const store2 = memStore({ consent: consented, auth: authed });
  let m = 0;
  const c2 = createCloud({ fetchFn: async (u) => { m++; return u.includes("securetoken") ? ok({ id_token: "I", refresh_token: "R", user_id: "uid1" }) : ok({}, 401); }, config: CFG, store: store2 });
  await assert.rejects(() => c2.uploadPages([node()]), (e) => e.kind === "auth");
  assert.equal(m, 3); // commit, refresh, commit
});

test("errors are classified: offline, rate limit, server; messages never contain tokens", async () => {
  const mk = (fn) => createCloud({ fetchFn: fn, config: CFG, store: memStore({ consent: consented, auth: authed }) });
  await assert.rejects(() => mk(async () => { throw new TypeError("Failed to fetch"); }).uploadPages([node()]), (e) => e.kind === "offline");
  await assert.rejects(() => mk(async () => ok({}, 429)).uploadPages([node()]), (e) => e.kind === "ratelimit");
  await assert.rejects(() => mk(async () => ok({}, 500)).uploadPages([node()]), (e) => e.kind === "http" && !e.message.includes("ID1"));
});

test("signOut and disconnect clear tokens without any network call", async () => {
  let calls = 0;
  const store = memStore({ consent: consented, auth: authed });
  const c = createCloud({ fetchFn: async () => { calls++; return ok(); }, config: CFG, store });
  await c.signOut();
  assert.equal(store.peek().auth, null);
  assert.equal(calls, 0);
  // the extension's disconnect: chromeStore semantics (null removes) + consent withdrawn
  const src = readFileSync(new URL("../lib/cloudsync.js", import.meta.url), "utf8");
  assert.match(src, /async function disconnect\(\)[\s\S]*auth: null, consent: null[\s\S]*clearSyncMarks/);
});

test("consent record and delete-my-cloud-data touch only the allowed paths", async () => {
  const seen = [];
  const store = memStore({ consent: { ...consented, remoteAt: null }, auth: authed });
  let listed = 0;
  const fetchFn = async (u, i) => {
    seen.push({ u, i });
    if (i.method === "GET") return ok(listed++ === 0 ? { documents: [{ name: "projects/test-proj/databases/(default)/documents/users/uid1/pages/a" }, { name: "projects/test-proj/databases/(default)/documents/users/uid1/pages/b" }] } : {});
    return ok({});
  };
  const c = createCloud({ fetchFn, config: CFG, store, now: () => 777 });
  await c.writeConsent();
  const w = JSON.parse(seen[0].i.body).writes[0].update;
  assert.equal(w.name, "projects/test-proj/databases/(default)/documents/users/uid1/meta/consent");
  assert.deepEqual(Object.keys(w.fields).sort(), ["acceptedAt", "syncEnabled", "version"]);
  assert.equal(w.fields.syncEnabled.booleanValue, true);
  assert.equal(store.peek().consent.remoteAt, 777);
  assert.equal(CONSENT_VERSION, 1);
  seen.length = 0;
  assert.equal(await c.deleteCloudPages(), 2);
  const deletes = seen.filter((s) => s.i.method === "POST").flatMap((s) => JSON.parse(s.i.body).writes.map((x) => x.delete));
  assert.deepEqual(deletes.map((d) => d.split("/").slice(-2).join("/")), ["pages/a", "pages/b"]);
  assert.ok(seen.every((s) => !s.u.includes("/meta")));
});

test("the sync runtime has no way to reach Firebase except through lib/cloud.js", () => {
  for (const f of ["../lib/cloudsync.js", "../dashboard-cloud.js", "../background.js"]) {
    const t = readFileSync(new URL(f, import.meta.url), "utf8");
    assert.ok(!/\bfetch\(/.test(t.replace(/\/\/.*$/gm, "")) || f.endsWith("background.js"), f);
  }
});
