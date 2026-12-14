import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { cleanNode, parseBackup, buildBackup } from "../lib/backup.js";
import { pageDoc, PAGE_FIELDS, createCloud } from "../lib/cloud.js";
import { isRestrictedUrl, isExcluded } from "../lib/exclude.js";
import { cleanUrl } from "../lib/urlclean.js";
import { redactText } from "../lib/redact.js";

const root = new URL("..", import.meta.url).pathname;
const src = (f) => readFileSync(root + f, "utf8");
const manifest = JSON.parse(src("manifest.json"));
const jsFiles = [...readdirSync(root).filter((f) => f.endsWith(".js")), ...readdirSync(root + "lib").filter((f) => f.endsWith(".js")).map((f) => "lib/" + f)];

test("(a) addresses are cleaned before they are stored, imported or uploaded", () => {
  assert.match(src("background.js"), /url: cleanUrl\(page\.url\)/);                 // capture
  assert.match(src("lib/importer.js"), /cleanUrl\(it\.url\)/);                      // Chrome history import
  assert.match(src("lib/backup.js"), /url: cleanUrl\(n\.url\)/);                    // backup import
  assert.match(src("lib/cloud.js"), /url: cleanUrl\(String\(node\.url/);            // upload
  const dirty = "https://user:pw@shop.example/p?id=7&utm_source=x&fbclid=Z#access_token=abc123";
  assert.equal(cleanUrl(dirty), "https://shop.example/p?id=7");
  assert.equal(pageDoc({ id: "a", url: dirty, title: "t", time: 1 }).url, "https://shop.example/p?id=7");
});

test("(a)(b) an imported backup file is untrusted: addresses are cleaned and text is redacted", () => {
  const n = cleanNode({ id: "x", url: "https://a.example/p?utm_medium=m&k=1#id_token=zzz", title: "Mail bob@x.com", time: 5, snippet: "call (555) 123-4567 or card 4111 1111 1111 1111" });
  assert.equal(n.url, "https://a.example/p?k=1");
  assert.equal(n.title, "Mail [email]");
  assert.match(n.snippet, /\[number\].*\[card\]/);
  const file = JSON.stringify({ format: "ttw-backup", version: 1, exportedAt: 1, settings: {}, nodes: [{ id: "x", url: "https://u:p@a.example/?gclid=1", title: "T", time: 5, snippet: "token 0123456789abcdef0123456789abcdef!" }] });
  const p = parseBackup(file);
  assert.equal(p.ok, true); assert.equal(p.nodes[0].url, "https://a.example/"); assert.match(p.nodes[0].snippet, /\[token\]/);
});

test("(b) old stored titles are masked right before upload; the snippet is never uploaded", () => {
  const d = pageDoc({ id: "a", url: "https://a.example/", title: "Invoice for bob@x.com", time: 1, snippet: "SECRET SNIPPET" });
  assert.equal(d.title, "Invoice for [email]");
  assert.deepEqual(Object.keys(d).sort(), [...PAGE_FIELDS].sort());
  assert.ok(!JSON.stringify(d).includes("SECRET"));
});

test("(b) every route to an AI provider masks sensitive text", () => {
  assert.match(src("lib/indexer.js"), /embed\(DOC_PREFIX \+ redactText\(buildEmbedText\(n\)\)/);   // page text for search vectors
  assert.match(src("dashboard-search.js"), /embed\(QUERY_PREFIX \+ redactText\(U\.contentText\)/);   // the typed question
  assert.match(src("lib/rag.js"), /redactText\(String\(s \|\| ""\)\)/);                              // chat context and summaries (cleanText)
  assert.match(src("lib/aitext.js"), /cleanText\(n\.snippet, 380\)/);
  assert.match(src("background.js"), /snippet: decision\.keepSnippet \? redactText\(page\.snippet \|\| ""\) : ""/);   // storage (research only)
});

test("(c) no innerHTML, insertAdjacentHTML, outerHTML or document.write with any text in the extension", () => {
  for (const f of jsFiles) for (const [i, line] of src(f).split("\n").entries()) {
    if (/^\s*\/\//.test(line)) continue;
    assert.ok(!/\.(innerHTML|outerHTML)\s*[+]?=|insertAdjacentHTML\(|document\.write\(/.test(line), `${f}:${i + 1}`);
  }
});

test("(d)(e)(f)(h) encryption, login hardening, rules and key storage exist (details are tested in privacy.test.js)", () => {
  const crypto = src("lib/cryptofield.js");
  assert.match(crypto, /AES-GCM/); assert.match(crypto, /PBKDF2/); assert.match(crypto, /SHA-256/); assert.match(crypto, /PBKDF2_ITERATIONS = 600000/);
  assert.match(src("lib/cloud.js"), /MIN_PASSWORD = 10/); assert.match(src("lib/cloud.js"), /GENERIC_SIGNIN_ERROR/); assert.match(src("lib/cloud.js"), /async function sendVerifyEmail/);
  assert.match(src("firestore.rules"), /request\.auth\.uid == uid/);
  const keys = src("dashboard-backup.js").match(/chrome\.storage\.local\.get\((\[[^\]]+\])\)/)[1];
  assert.ok(!/ApiKey|cloud|token/i.test(keys));
  const settings = buildBackup({ nodes: [], settings: { embedApiKey: "EK1", chatApiKey: "CK2", cloudAuth: { idToken: "T" } } });
  assert.ok(!/EK1|CK2|idToken/.test(JSON.stringify(settings)));
});

test("manifest: minimum permissions, strict CSP (no inline or remote scripts), incognito never recorded", () => {
  assert.deepEqual([...manifest.permissions].sort(), ["storage", "tabs", "webNavigation"]);
  assert.deepEqual(manifest.optional_permissions, ["history"]);
  assert.deepEqual(manifest.host_permissions, ["http://*/*", "https://*/*", "https://identitytoolkit.googleapis.com/*", "https://securetoken.googleapis.com/*", "https://firestore.googleapis.com/*"]);
  const csp = manifest.content_security_policy.extension_pages;
  assert.match(csp, /script-src 'self'/); assert.match(csp, /object-src 'none'/); assert.ok(!/unsafe-inline|unsafe-eval/.test(csp));
  const scriptSrc = csp.split(";").find((d) => d.trim().startsWith("script-src"));
  assert.ok(!/https?:|\*/.test(scriptSrc));
  assert.equal(manifest.incognito, "not_allowed");
  assert.match(src("background.js"), /if \(tab\.incognito\) return;/);
  for (const f of ["dashboard.html"]) { const h = src(f); assert.ok(!/<script\b(?![^>]*\ssrc=)[^>]*>\s*\S/i.test(h) && !/\son[a-z]+\s*=/i.test(h)); }
});

test("capture rules never record chrome://, extension, devtools, file:, view-source or other non-web pages", () => {
  for (const u of ["chrome://settings", "chrome-extension://abc/dashboard.html", "devtools://devtools/bundled/inspector.html", "file:///etc/passwd", "view-source:https://a.com", "about:blank", "data:text/html,x", "blob:https://a.com/x", "chrome-untrusted://x", "javascript:alert(1)", "ftp://x/y", "not a url"]) assert.equal(isRestrictedUrl(u), true, u);
  assert.equal(isRestrictedUrl("https://example.com/"), false);
  assert.match(src("manifest.json"), /"matches": \[\s*"http:\/\/\*\/\*",\s*"https:\/\/\*\/\*"\s*\]/);   // the content script runs only on web pages
  assert.match(src("background.js"), /isExcluded\(tab\.url, settings\.excludeUser\)/);
  assert.equal(isExcluded("https://mybank.com/a", []), true); assert.equal(isExcluded("https://a.com/login", []), true);
});

test("no network call to Firebase happens before the user opts in (consent, then sign-in)", async () => {
  let calls = 0;
  const store = { get: async () => ({ consent: null, auth: null, paused: false }), set: async () => {} };
  const c = createCloud({ fetchFn: async () => { calls++; return { ok: true, status: 200, json: async () => ({}) }; }, config: { apiKey: "k", projectId: "p" }, store });
  for (const f of [() => c.signUp("a@b.co", "longenough1"), () => c.signIn("a@b.co", "x"), () => c.sendPasswordReset("a@b.co"), () => c.uploadPages([{ id: "a", url: "https://a.example/", title: "t", time: 1 }]), () => c.deleteCloudPages(), () => c.refresh()]) await assert.rejects(f);
  assert.equal(calls, 0);
  // and nothing in the extension talks to Firebase except lib/cloud.js
  for (const f of jsFiles) if (f !== "lib/cloud.js" && f !== "lib/cloudsync.js" && f !== "firebase-config.js") assert.ok(!/firestore\.googleapis|identitytoolkit|securetoken/.test(src(f)), f);
});
