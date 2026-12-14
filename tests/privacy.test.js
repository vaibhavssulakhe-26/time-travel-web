import test from "node:test";
import assert from "node:assert/strict";
import { cleanUrl, fragmentHoldsToken } from "../lib/urlclean.js";
import { redactText, luhn, MARKS } from "../lib/redact.js";

test("URL hygiene: tracking parameters are removed, other parameters stay in order", () => {
  assert.equal(cleanUrl("https://a.com/p?utm_source=x&id=7&utm_medium=y&fbclid=Z&gclid=Q"), "https://a.com/p?id=7");
  assert.equal(cleanUrl("https://a.com/p?utm_source=x"), "https://a.com/p");
  assert.equal(cleanUrl("https://a.com/p?mc_eid=1&mc_cid=2&q=search+words&page=2"), "https://a.com/p?q=search+words&page=2");
  assert.equal(cleanUrl("https://a.com/?_ga=1&_gl=2&msclkid=3&igshid=4&yclid=5&twclid=6"), "https://a.com/");
  assert.equal(cleanUrl("https://a.com/p?UTM_Campaign=Spring&x=1"), "https://a.com/p?x=1");
  assert.equal(cleanUrl("https://a.com/p?q=utm_source"), "https://a.com/p?q=utm_source"); // a value is not a parameter name
  assert.equal(cleanUrl("https://a.com/p?id=7"), "https://a.com/p?id=7");               // nothing to remove: unchanged
});

test("URL hygiene: credentials are removed", () => {
  assert.equal(cleanUrl("https://user:pa55@example.com/x"), "https://example.com/x");
  assert.equal(cleanUrl("http://admin@example.com:8080/x?utm_x=1"), "http://example.com:8080/x");
});

test("URL hygiene: token fragments are removed, ordinary fragments stay", () => {
  assert.equal(cleanUrl("https://a.com/cb#access_token=abc123&token_type=bearer"), "https://a.com/cb");
  assert.equal(cleanUrl("https://a.com/cb#id_token=eyJabc.def.ghi"), "https://a.com/cb");
  assert.equal(cleanUrl("https://a.com/cb#code=xyz&state=1"), "https://a.com/cb");
  assert.equal(cleanUrl("https://a.com/doc#installation"), "https://a.com/doc#installation");
  assert.equal(cleanUrl("https://a.com/doc#section-2"), "https://a.com/doc#section-2");
  assert.equal(cleanUrl("https://a.com/x#" + "Ab1".repeat(14)), "https://a.com/x"); // one long opaque string
  assert.equal(fragmentHoldsToken("#top"), false);
  assert.equal(fragmentHoldsToken(""), false);
});

test("URL hygiene: bad or non-web input is returned unchanged, cleaning is idempotent", () => {
  for (const v of ["not a url", "chrome://settings", "", "file:///etc/hosts", "javascript:alert(1)"]) assert.equal(cleanUrl(v), v);
  const once = cleanUrl("https://u:p@a.com/p?utm_source=1&k=2#access_token=t");
  assert.equal(cleanUrl(once), once);
});

test("redaction: emails", () => {
  assert.equal(redactText("Write to jane.doe+tag@mail.example.co.uk today"), `Write to ${MARKS.email} today`);
  assert.equal(redactText("a@b.io and c@d.org"), `${MARKS.email} and ${MARKS.email}`);
});

test("redaction: card-like numbers (Luhn-valid only)", () => {
  assert.ok(luhn("4111111111111111") && !luhn("4111111111111112"));
  assert.equal(redactText("Card 4111 1111 1111 1111 expires"), `Card ${MARKS.card} expires`);
  assert.equal(redactText("pay 4111-1111-1111-1111."), `pay ${MARKS.card}.`);
  assert.equal(redactText("order 1234 5678 9012 3456"), "order 1234 5678 9012 3456"); // not Luhn-valid: left alone
});

test("redaction: phone-like numbers need separators and 10-15 digits", () => {
  assert.equal(redactText("Call (555) 123-4567 now"), `Call ${MARKS.phone} now`);
  assert.equal(redactText("Call +44 20 7946 0958 now"), `Call ${MARKS.phone} now`);
  assert.equal(redactText("tel 555.123.4567"), `tel ${MARKS.phone}`);
});

test("redaction: long token-like strings and JWTs", () => {
  assert.equal(redactText("key sk1234567890abcdefghij1234567890abcdef used"), `key ${MARKS.token} used`);
  assert.equal(redactText("jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcDEF123456xyz end"), `jwt ${MARKS.token} end`);
  assert.equal(redactText("session 0123456789abcdef0123456789abcdef!"), `session ${MARKS.token}!`);
});

test("redaction does not touch normal text", () => {
  const normal = [
    "Released on 2024-05-12 for 1,299.00 dollars, version 1.2.3.4",
    "Dormitory beds from 32 per night, booking opens 60 days ahead. 46 km over 3 days.",
    "ISBN 978-3-16-148410-0 and call number 12-34-56",
    "Published 12/05/2024 at 10:30, pages 120-145, room 4B",
    "Ultralight 14 from 1,149; Workhorse 15 from 999 with 16 GB. Call 911.",
    "The internationalization-and-localization-considerations-document is long",
    "https://example.com/some/path/with-many-words-in-it-but-readable",
    "In 2019-2024 sales grew 12.5%. Reference 2024-0001.",
    "Dot product divided by the product of the vector lengths. Guard against zero.",
    "Ünïcode text, Café Münster, 日本語のテキスト, and emoji 🙂 stay.",
  ];
  for (const s of normal) assert.equal(redactText(s), s, s);
  assert.equal(redactText(""), ""); assert.equal(redactText(null), ""); assert.equal(redactText(undefined), "");
  assert.equal(redactText(redactText("a@b.co 4111 1111 1111 1111")), redactText("a@b.co 4111 1111 1111 1111")); // idempotent
});

// ======================= login hardening =======================
import { readFileSync } from "node:fs";
import { createCloud, CloudError, MIN_PASSWORD, GENERIC_SIGNIN_ERROR, GENERIC_SIGNUP_ERROR, PAGE_FIELDS, ENC_FIELD, pageDoc } from "../lib/cloud.js";
import { LOCAL_NODE_FIELDS, SYNC_FIELDS, SYNC_CONSENT_FIELDS, AI_EMBED_FIELDS, ROWS, renderLeave } from "../lib/privacy.js";
import { buildEmbedText } from "../lib/search.js";
import { pickSettings, buildBackup, safeSettings } from "../lib/backup.js";

const src = (f) => readFileSync(new URL("../" + f, import.meta.url), "utf8");
const CFG = { apiKey: "test-key", projectId: "p" };
const mem = (init = {}) => { let st = { consent: { version: 1, acceptedAt: 1, syncEnabled: true, remoteAt: 1 }, auth: null, paused: false, ...init }; return { get: async () => ({ ...st }), set: async (p) => { st = { ...st, ...p }; }, peek: () => st }; };
const res = (status, body = {}) => ({ ok: status < 400, status, json: async () => body, clone() { return this; } });

test("login: sign-up needs at least 10 characters; sign-in only needs a password; nothing is sent for a short one", async () => {
  assert.equal(MIN_PASSWORD, 10);
  let calls = 0;
  const c = createCloud({ fetchFn: async () => { calls++; return res(200, { idToken: "i", refreshToken: "r", localId: "u", email: "a@b.co" }); }, config: CFG, store: mem() });
  await assert.rejects(() => c.signUp("a@b.co", "123456789"), (e) => e instanceof CloudError && e.kind === "input");
  assert.equal(calls, 0);
  await c.signUp("a@b.co", "1234567890");
  await c.signIn("a@b.co", "short"); // an existing account may have an older, shorter password
  assert.equal(calls, 2);
  await assert.rejects(() => c.signIn("a@b.co", ""), (e) => e.kind === "input");
});

test("login: failures are generic, whatever the server says (no hint whether an email exists)", async () => {
  for (const code of ["EMAIL_NOT_FOUND", "INVALID_PASSWORD", "INVALID_LOGIN_CREDENTIALS", "USER_DISABLED"]) {
    const c = createCloud({ fetchFn: async () => res(400, { error: { message: code } }), config: CFG, store: mem() });
    await assert.rejects(() => c.signIn("a@b.co", "whatever-pw"), (e) => e.message === GENERIC_SIGNIN_ERROR && !e.message.includes(code));
  }
  const c2 = createCloud({ fetchFn: async () => res(400, { error: { message: "EMAIL_EXISTS" } }), config: CFG, store: mem() });
  await assert.rejects(() => c2.signUp("a@b.co", "long-enough-pw"), (e) => e.message === GENERIC_SIGNUP_ERROR && !/exist|already|registered/i.test(e.message));
  assert.equal(GENERIC_SIGNIN_ERROR.includes("@"), false);
  // password reset answers the same whether or not the email exists
  for (const status of [200, 400]) {
    const c3 = createCloud({ fetchFn: async () => res(status, status === 400 ? { error: { message: "EMAIL_NOT_FOUND" } } : {}), config: CFG, store: mem() });
    assert.equal(await c3.sendPasswordReset("a@b.co"), undefined);
  }
});

test("login: verification email goes through the REST client and the status can be read", async () => {
  const seen = [];
  const store = mem({ auth: { idToken: "ID", refreshToken: "RT", uid: "u", email: "a@b.co" } });
  const c = createCloud({ fetchFn: async (u, i) => { seen.push({ u, body: JSON.parse(i.body) }); return u.includes("accounts:lookup") ? res(200, { users: [{ emailVerified: false }] }) : res(200, {}); }, config: CFG, store });
  await c.sendVerifyEmail();
  assert.match(seen[0].u, /accounts:sendOobCode/); assert.equal(seen[0].body.requestType, "VERIFY_EMAIL"); assert.equal(seen[0].body.idToken, "ID");
  assert.equal(await c.verificationStatus(), false);
  const c2 = createCloud({ fetchFn: async () => res(200, { users: [{ emailVerified: true }] }), config: CFG, store });
  assert.equal(await c2.verificationStatus(), true);
  const c3 = createCloud({ fetchFn: async () => res(500), config: CFG, store });
  assert.equal(await c3.verificationStatus(), null);
});

test("login: sign out removes every token, and no source logs tokens or passwords", async () => {
  const store = mem({ auth: { idToken: "ID", refreshToken: "RT", uid: "u", email: "a@b.co" } });
  const c = createCloud({ fetchFn: async () => { throw new Error("no network needed"); }, config: CFG, store });
  await c.signOut();
  assert.equal(store.peek().auth, null);
  assert.ok(!JSON.stringify(store.peek()).match(/ID|RT/));
  for (const f of ["lib/cloud.js", "lib/cloudsync.js", "dashboard-cloud.js"]) for (const line of src(f).split("\n")) {
    if (/console\.|logEvent\(/.test(line)) assert.ok(!/token|password|idToken|refreshToken|pass/i.test(line), f + ": " + line.trim());
  }
  assert.match(src("lib/cloudsync.js"), /async function disconnect\(\)[\s\S]*auth: null, consent: null/);
  assert.match(src("dashboard-cloud.js"), /type="password"|cloudPass/);
  assert.match(src("dashboard.html"), /id="cloudPass" type="password"/);
});

// ======================= Firestore rules =======================
test("firestore.rules allows exactly the fields lib/cloud.js uploads, owner only, with length limits", () => {
  const rules = src("firestore.rules");
  const list = (re) => { const m = rules.match(re); assert.ok(m, "pattern not found: " + re); return [...m[1].matchAll(/'([A-Za-z]+)'/g)].map((x) => x[1]); };
  const only = list(/validPage[\s\S]*?hasOnly\(\[([^\]]+)\]\)/);
  assert.deepEqual([...only].sort(), [...PAGE_FIELDS, ENC_FIELD].sort(), "hasOnly matches PAGE_FIELDS + enc");
  assert.deepEqual(list(/validPage[\s\S]*?hasAll\(\[([^\]]+)\]\)/).sort(), ["id", "title", "url", "visitedAt"]);
  assert.deepEqual(list(/validConsent[\s\S]*?hasOnly\(\[([^\]]+)\]\)/).sort(), [...SYNC_CONSENT_FIELDS].sort());
  assert.match(rules, /request\.auth != null && request\.auth\.uid == uid/);
  assert.match(rules, /match \/users\/\{uid\}\/pages\/\{pageId\}/);
  assert.match(rules, /match \/users\/\{uid\}\/meta\/consent/);
  assert.match(rules, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;/);
  assert.match(rules, /d\.url\.size\(\) <= \d+/); assert.match(rules, /d\.title\.size\(\) <= \d+/);
  assert.ok(!/allow [a-z, ]+: if true/.test(rules));
  // a real document from pageDoc has no field the rules would reject
  const doc = pageDoc({ id: "n1", url: "https://a.com/x", title: "T", time: 5, snippet: "SECRET", parentId: null });
  for (const k of Object.keys(doc)) assert.ok(only.includes(k), k);
});

// ======================= "What leaves your device" matches the code =======================
test("the privacy table matches the code: stored fields, uploaded fields, AI fields", () => {
  // every field background.js writes into a page record is listed
  const bg = src("background.js");
  const lit = bg.slice(bg.indexOf("const node = {"), bg.indexOf("await addNode(node, shot)"));
  const keys = [...lit.matchAll(/^\s{4}([a-zA-Z]+)[:,]/gm)].map((m) => m[1]);
  assert.ok(keys.length >= 12, "found the node literal: " + keys.join());
  for (const k of keys) assert.ok(LOCAL_NODE_FIELDS.includes(k), `background.js stores "${k}" but the table does not list it`);
  // everything uploaded is stored locally under some name (visitedAt <- time, domain derived from url)
  const derived = { visitedAt: "time", domain: "url" };
  for (const f of SYNC_FIELDS) assert.ok(LOCAL_NODE_FIELDS.includes(derived[f] || f), f);
  assert.deepEqual(Object.keys(pageDoc({ id: "a", url: "https://a.com", title: "t", time: 1 })).sort(), [...SYNC_FIELDS].sort());
  // the embedding text is exactly title, website and snippet
  const probe = buildEmbedText({ title: "TITLEX", url: "https://hostx.example/p", snippet: "SNIPX", parentId: "PARENTX", tabId: 99 });
  for (const f of ["TITLEX", "hostx.example", "SNIPX"]) assert.ok(probe.includes(f));
  assert.ok(!probe.includes("PARENTX") && !probe.includes("99"));
  assert.deepEqual(AI_EMBED_FIELDS, ["title", "domain", "snippet"]);
  // it renders as a table with a row per entry
  const mk = (tag) => ({ tag, kids: [], className: "", append(...k) { this.kids.push(...k); }, replaceChildren() { this.kids = []; } });
  const root = mk("div");
  renderLeave(root, { createElement: mk, createTextNode: (t) => ({ text: t }) });
  const text = (n) => (n.text !== undefined ? n.text : (n.kids || []).map(text).join(" "));
  const all = text(root);
  for (const r of ROWS) assert.ok(all.includes(r.what));
  assert.match(all, /Never uploaded or sent/);
});

// ======================= keys and tokens stay local =======================
test("own-key AI provider keys and sign-in tokens never go into backups or the cloud document", () => {
  const settings = { paused: true, excludeUser: ["x.com"], effects: true, stripLayout: "flow", embedProvider: "api", embedBaseUrl: "https://api.example", embedModel: "m",
    embedApiKey: "EMBEDKEY123", chatApiKey: "CHATKEY456", cloudAuth: { idToken: "TOK1", refreshToken: "TOK2" }, cloudPaused: true };
  const picked = pickSettings(settings);
  const json = JSON.stringify(buildBackup({ nodes: [], settings }));
  for (const secret of ["EMBEDKEY123", "CHATKEY456", "TOK1", "TOK2", "embedApiKey", "chatApiKey", "cloudAuth"]) assert.ok(!json.includes(secret), secret);
  assert.deepEqual(Object.keys(picked).sort(), ["effects", "embedBaseUrl", "embedModel", "embedProvider", "excludeUser", "paused", "stripLayout"]);
  assert.deepEqual(safeSettings({ ...settings, embedApiKey: "K" }), { effects: true, stripLayout: "flow", excludeUser: ["x.com"] });
  // the export code reads a fixed list of storage keys that excludes every key and token
  const exp = src("dashboard-backup.js");
  const list = exp.match(/chrome\.storage\.local\.get\((\[[^\]]+\])\)/)[1];
  assert.ok(!/ApiKey|cloud|token|Auth/i.test(list), list);
  // the sync client has no way to read provider keys
  for (const f of ["lib/cloud.js", "lib/cloudsync.js"]) assert.ok(!/embedApiKey|chatApiKey/.test(src(f)), f);
  const doc = JSON.stringify(pageDoc({ id: "a", url: "https://a.com", title: "t", time: 1, embedApiKey: "EMBEDKEY123", chatApiKey: "C", cloudAuth: "T" }));
  assert.ok(!/EMBEDKEY|chatApiKey|cloudAuth/.test(doc));
  // keys are read and written only through chrome.storage.local
  assert.match(src("lib/settings.js"), /chrome\.storage\.local/); assert.ok(!/storage\.sync/.test(src("lib/settings.js") + src("lib/llmconfig.js") + src("lib/cloudsync.js")));
});

test("no innerHTML, insertAdjacentHTML, outerHTML or document.write anywhere in the extension code", async () => {
  const { readdirSync } = await import("node:fs");
  const root = new URL("..", import.meta.url).pathname;
  const files = [...readdirSync(root).filter((f) => f.endsWith(".js")), ...readdirSync(root + "lib").map((f) => "lib/" + f).filter((f) => f.endsWith(".js"))];
  for (const f of files) for (const [i, line] of src(f).split("\n").entries()) {
    if (/^\s*\/\//.test(line)) continue;
    assert.ok(!/\.(innerHTML|outerHTML)\s*[+]?=|insertAdjacentHTML\(|document\.write\(|\$\{[^}]*\}\s*<\/?[a-z]/i.test(line) || /^\s*\/\//.test(line), `${f}:${i + 1}: ${line.trim()}`);
  }
});

// ======================= optional passphrase encryption =======================
import { encryptRecord, decryptField, makeCheck, verifyCheck, sealPageDoc, deriveKey, checkPassphrase, PBKDF2_ITERATIONS, MIN_PASSPHRASE, toB64, fromB64, CryptoFieldError } from "../lib/cryptofield.js";
import { planPending, syncHash, buildDocWrites } from "../lib/cloud.js";
const FAST = 1000; // iterations for tests only; the real constant is checked below
const PASS = "correct horse battery";

test("encryption: round trip, random salt and IV every time, no plaintext in the output", async () => {
  const a = await encryptRecord(PASS, "n1", { url: "https://secret.example/a?q=1", title: "My private title" }, FAST);
  const b = await encryptRecord(PASS, "n1", { url: "https://secret.example/a?q=1", title: "My private title" }, FAST);
  assert.notEqual(a.url, b.url); assert.notEqual(a.title, b.title);
  const parts = a.url.split(".");
  assert.equal(parts.length, 4); assert.equal(parts[0], "v1");
  assert.equal(fromB64(parts[1]).length, 16); assert.equal(fromB64(parts[2]).length, 12);
  assert.notEqual(a.url.split(".")[1], b.url.split(".")[1]); // salt differs per record
  assert.notEqual(a.url.split(".")[2], a.title.split(".")[2]); // IV differs per field
  assert.equal(a.url.split(".")[1], a.title.split(".")[1]); // one key derivation per record
  assert.ok(!JSON.stringify(a).includes("secret.example") && !JSON.stringify(a).includes("private"));
  assert.equal(await decryptField(PASS, a.url, "n1", "url", FAST), "https://secret.example/a?q=1");
  assert.equal(await decryptField(PASS, a.title, "n1", "title", FAST), "My private title");
});

test("encryption: a wrong passphrase, a different record or field, or a changed byte all fail", async () => {
  const a = await encryptRecord(PASS, "n1", { url: "u", title: "t" }, FAST);
  await assert.rejects(() => decryptField("another passphrase!", a.url, "n1", "url", FAST), (e) => e instanceof CryptoFieldError && e.kind === "passphrase");
  await assert.rejects(() => decryptField(PASS, a.url, "n2", "url", FAST), (e) => e.kind === "passphrase");      // moved to another document
  await assert.rejects(() => decryptField(PASS, a.url, "n1", "title", FAST), (e) => e.kind === "passphrase");    // swapped field
  const p = a.url.split("."); const ct = fromB64(p[3]); ct[0] ^= 1; p[3] = toB64(ct);
  await assert.rejects(() => decryptField(PASS, p.join("."), "n1", "url", FAST), (e) => e.kind === "passphrase");
  await assert.rejects(() => decryptField(PASS, "plain text", "n1", "url", FAST), (e) => e.kind === "format");
  await assert.rejects(() => encryptRecord("short", "n1", { url: "u" }, FAST), (e) => e.kind === "weak");
  assert.throws(() => checkPassphrase("x".repeat(MIN_PASSPHRASE - 1)), CryptoFieldError);
  assert.doesNotThrow(() => checkPassphrase("x".repeat(MIN_PASSPHRASE)));
});

test("encryption: the real key derivation uses PBKDF2-SHA-256 with a high iteration count and works", async () => {
  assert.ok(PBKDF2_ITERATIONS >= 600000);
  const src_ = src("lib/cryptofield.js");
  assert.match(src_, /"PBKDF2"/); assert.match(src_, /hash: "SHA-256"/); assert.match(src_, /name: "AES-GCM", length: 256/);
  const key = await deriveKey(PASS, new Uint8Array(16)); // default iterations
  assert.equal(key.algorithm.name, "AES-GCM");
  const check = await makeCheck(PASS);
  assert.equal(await verifyCheck(PASS, check), true);
  assert.equal(await verifyCheck("not the passphrase", check), false);
});

test("encryption: the check value verifies a passphrase without storing it", async () => {
  const check = await makeCheck(PASS, FAST);
  assert.ok(!check.includes(PASS));
  assert.equal(await verifyCheck(PASS, check, FAST), true);
  assert.equal(await verifyCheck("wrong passphrase here", check, FAST), false);
  assert.equal(await verifyCheck(PASS, "garbage", FAST), false);
});

test("encryption: a sealed page document keeps only allowed fields, hides url, title and host, and sets enc", async () => {
  const doc = pageDoc({ id: "n1", url: "https://secret.example/a", title: "Private", time: 5, parentId: "p", tabId: 3 });
  const sealed = await sealPageDoc(PASS, doc, FAST);
  assert.equal(sealed.enc, true); assert.equal(sealed.domain, null);
  assert.ok(sealed.url.startsWith("v1.") && sealed.title.startsWith("v1."));
  assert.deepEqual(Object.keys(sealed).sort(), [...PAGE_FIELDS, ENC_FIELD].sort());
  const w = JSON.stringify(buildDocWrites("p", "u", [sealed]));
  assert.ok(!/secret\.example|Private/.test(w));
  assert.ok(sealed.id === "n1" && sealed.visitedAt === 5 && sealed.parentId === "p");
});

test("encryption: switching mode re-uploads everything; the passphrase is never stored or uploaded", () => {
  const n = { id: "n", url: "https://a.com/", title: "t", time: 1, syncedAt: 9 };
  n.syncHash = syncHash(n, "u", "plain");
  assert.equal(planPending([n], [], "u", "plain").length, 0);
  assert.equal(planPending([n], [], "u", "enc").length, 1);
  const sync = src("lib/cloudsync.js");
  assert.match(sync, /let passphrase = null;/);
  // the passphrase variable is never passed to a storage or network call
  for (const line of sync.split("\n")) if (/storage\.local\.set|storage\.session\.set|console\./.test(line)) assert.ok(!/passphrase|\bpass\b/.test(line), line.trim());
  assert.ok(!/passphrase|cloudPassphrase/.test(src("lib/cloud.js").replace(/\/\/.*$/gm, "")), "the REST client never sees the passphrase");
  assert.match(src("dashboard.html"), /cannot be read/);
});

// ---- found by an independent review: a reload or a late title change must not write raw text over redacted text
import { refreshPatch } from "../lib/parent.js";
test("redaction is not undone by a reload, a re-render or a late title change", () => {
  const stored = { title: redactText("Invoice for bob@x.com"), snippet: redactText("card 4111 1111 1111 1111") };
  assert.equal(stored.title, "Invoice for [email]");
  const page = { title: "Invoice for bob@x.com", snippet: "card 4111 1111 1111 1111" };
  assert.equal(Object.keys(refreshPatch(stored, page)).length, 2, "raw page text would overwrite the stored text");
  assert.deepEqual(refreshPatch(stored, { title: redactText(page.title), snippet: redactText(page.snippet) }), {}, "redacted first: nothing to write");
  const bg = src("background.js");
  assert.match(bg, /refreshPatch\(node, \{ title: redactText\(page\.title\), snippet: decision\.keepSnippet \? redactText\(page\.snippet\) : "" \}\)/);
  assert.match(bg, /updateNodeFields\(last\.id, \{ title: redactText\(info\.title\) \}\)/);
  assert.ok(!/refreshPatch\(node, page\)/.test(bg));
});
test("a running sync loop notices that encryption was switched on or off", () => {
  const sync = src("lib/cloudsync.js");
  assert.match(sync, /nowEnc && nowEnc\.on\) !== encOn \|\| \(encOn && !passphrase\)\) return run\(\)/);
});
