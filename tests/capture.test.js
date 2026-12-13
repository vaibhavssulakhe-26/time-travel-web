import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { isExcluded, isRestrictedUrl, matchesUserEntry } from "../lib/exclude.js";
import { visitAction, refreshPatch, DEDUPE_WINDOW_MS } from "../lib/parent.js";
import { cleanSnippet } from "../lib/snippet.js";
import { canCapture, markCapture } from "../lib/throttle.js";

test("restricted pages are never recorded", () => {
  for (const u of [
    "chrome://settings", "chrome-extension://abc/dashboard.html", "about:blank", "devtools://devtools/bundled/x.html",
    "https://chromewebstore.google.com/detail/x", "https://chrome.google.com/webstore/detail/x",
    "file:///home/a/b.html", "view-source:https://a.com", "data:text/html,hi", "javascript:void(0)", "garbage",
  ]) { assert.equal(isRestrictedUrl(u), true, u); assert.equal(isExcluded(u), true, u); }
  assert.equal(isRestrictedUrl("https://example.com/webstore"), false);
  assert.equal(isRestrictedUrl("https://chrome.google.com/other"), false);
});

test("user patterns: domain, wildcard, host+path, path-only, keyword", () => {
  const m = (e, url) => { const u = new URL(url); return matchesUserEntry(e, u.hostname, u.pathname + u.search); };
  assert.equal(m("example.com", "https://a.example.com/x"), true);
  assert.equal(m("example.com", "https://notexample.com/x"), false); // no substring false positive
  assert.equal(m("*.example.com", "https://sub.example.com/"), true);
  assert.equal(m("https://www.example.com", "https://example.com/"), true);
  assert.equal(m("example.com/private", "https://example.com/private/a"), true);
  assert.equal(m("example.com/private", "https://example.com/privateer"), true); // prefix match is documented
  assert.equal(m("example.com/private", "https://example.com/public"), false);
  assert.equal(m("example.com/private", "https://other.com/private"), false);
  assert.equal(m("/admin", "https://any.org/admin/users"), true);
  assert.equal(m("/admin", "https://any.org/x/admin"), false);
  assert.equal(m("secretword", "https://a.com/the-secretword-page"), true);
  assert.equal(m("", "https://a.com/"), false);
});

test("same URL in same tab within 30 s updates; later is a new node without a self chain", () => {
  const last = { id: "n1", url: "https://a.com/x", at: 1000, parentId: "p0" };
  assert.deepEqual(visitAction(last, "https://a.com/x", 1000 + 5000), { kind: "update", nodeId: "n1" });
  assert.deepEqual(visitAction(last, "https://a.com/x#frag", 1000 + DEDUPE_WINDOW_MS), { kind: "update", nodeId: "n1" });
  assert.deepEqual(visitAction(last, "https://a.com/x", 1000 + DEDUPE_WINDOW_MS + 1), { kind: "new", lastNodeId: "p0" });
  assert.deepEqual(visitAction(last, "https://a.com/y", 1500), { kind: "new", lastNodeId: "n1" });
  assert.deepEqual(visitAction(null, "https://a.com/y", 1500), { kind: "new", lastNodeId: null });
});

test("title and snippet refresh only when changed and non-empty", () => {
  const node = { title: "Old", snippet: "same" };
  assert.deepEqual(refreshPatch(node, { title: "New", snippet: "same" }), { title: "New" });
  assert.deepEqual(refreshPatch(node, { title: "", snippet: "" }), {});
  assert.deepEqual(refreshPatch(node, { title: "Old", snippet: "more" }), { snippet: "more" });
});

test("snippet is whitespace-collapsed and capped near 600 chars", () => {
  assert.equal(cleanSnippet("  a \n\n b\t c "), "a b c");
  const long = ("word ".repeat(400));
  const s = cleanSnippet(long);
  assert.ok(s.length <= 600 && s.length > 500, String(s.length));
  assert.ok(!s.endsWith(" "));
});

test("screenshot throttle: one per 2 s per tab", () => {
  let map = {};
  assert.equal(canCapture(map, 1, 10000), true);
  map = markCapture(map, 1, 10000);
  assert.equal(canCapture(map, 1, 11000), false);
  assert.equal(canCapture(map, 2, 11000), true);
  assert.equal(canCapture(map, 1, 12000), true);
  assert.equal(canCapture(map, 1, 5000), true); // clock went backwards
  let big = {};
  for (let i = 0; i < 300; i++) big = markCapture(big, i, i);
  assert.ok(Object.keys(big).length <= 200);
});

// ---- content.js run against a tiny fake DOM (no browser): scripts, styles and form fields are skipped
function el(name, kids = [], attrs = {}) {
  return { nodeType: 1, nodeName: name, childNodes: kids, getAttribute: (k) => (k in attrs ? attrs[k] : null) };
}
const tx = (t) => ({ nodeType: 3, nodeValue: t });

test("content script snippet: skips script/style/inputs/editable, caps length, reports password field", () => {
  const body = el("BODY", [
    el("SCRIPT", [tx("var secret=1;")]), el("STYLE", [tx(".a{color:red}")]),
    el("P", [tx("Hello   world")]),
    el("INPUT", [tx("typed-secret")]), el("TEXTAREA", [tx("draft text")]),
    el("DIV", [tx("editable note")], { contenteditable: "true" }),
    el("DIV", [tx("hidden thing")], { hidden: "" }),
    el("P", [tx("x ".repeat(2000))]),
  ]);
  let listener;
  const ctx = {
    document: { body, title: "T", querySelector: (q) => (q.includes("password") ? el("INPUT") : null) },
    location: { href: "https://a.com/" },
    chrome: { runtime: { onMessage: { addListener: (f) => { listener = f; } } } },
  };
  vm.runInNewContext(readFileSync(new URL("../content.js", import.meta.url), "utf8"), ctx);
  let res;
  listener({ type: "ttw-collect" }, null, (r) => { res = r; });
  assert.ok(res.snippet.startsWith("Hello world"));
  for (const bad of ["secret", "color:red", "typed-secret", "draft text", "editable note", "hidden thing"]) assert.ok(!res.snippet.includes(bad), bad);
  assert.ok(res.snippet.length <= 600);
  assert.equal(res.hasPassword, true);
});
