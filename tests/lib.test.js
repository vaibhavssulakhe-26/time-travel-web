import test from "node:test";
import assert from "node:assert/strict";
import { isExcluded, normalizeUserEntries, isRecordableScheme } from "../lib/exclude.js";
import { pickParentId, resolveParent, isDuplicateVisit, sameUrl } from "../lib/parent.js";

test("default excludes: email, banking, health, login", () => {
  for (const u of [
    "https://mail.google.com/mail/u/0/", "https://outlook.live.com/mail/",
    "https://www.chase.com/", "https://mybank.example/", "https://www.paypal.com/x",
    "https://mychart.example.org/", "https://www.webmd.com/a", "https://example.com/login",
    "https://example.com/account/password", "https://accounts.google.com/signin",
  ]) assert.equal(isExcluded(u), true, u);
});

test("normal pages are allowed", () => {
  for (const u of ["https://en.wikipedia.org/wiki/Book", "https://news.ycombinator.com/item?id=1", "https://example.com/blog/post"])
    assert.equal(isExcluded(u), false, u);
});

test("non-http schemes and junk are excluded", () => {
  assert.equal(isExcluded("chrome://settings"), true);
  assert.equal(isExcluded("file:///etc/passwd"), true);
  assert.equal(isExcluded("not a url"), true);
  assert.equal(isRecordableScheme("https://a.com"), true);
  assert.equal(isRecordableScheme("about:blank"), false);
});

test("user exclude list matches host and host/path", () => {
  const list = normalizeUserEntries("Example.com/private\n# comment\n\nsecret.org");
  assert.deepEqual(list, ["example.com/private", "secret.org"]);
  assert.equal(isExcluded("https://www.example.com/private/x", list), true);
  assert.equal(isExcluded("https://example.com/public", list), false);
  assert.equal(isExcluded("https://a.secret.org/", list), true);
});

test("parent heuristic", () => {
  assert.equal(pickParentId({ lastNodeId: "a", openerNodeId: "b" }), "a");
  assert.equal(pickParentId({ openerNodeId: "b" }), "b");
  assert.equal(pickParentId({}), null);
  assert.equal(pickParentId(), null);
});

test("duplicate visit ignores hash only", () => {
  assert.equal(isDuplicateVisit("https://a.com/x#1", "https://a.com/x#2"), true);
  assert.equal(isDuplicateVisit("https://a.com/x", "https://a.com/y"), false);
  assert.equal(isDuplicateVisit(null, "https://a.com/x"), false);
});

test("sameUrl ignores hash, rejects missing/different", () => {
  assert.equal(sameUrl("https://a.com/x#a", "https://a.com/x"), true);
  assert.equal(sameUrl("https://a.com/x", "https://a.com/y"), false);
  assert.equal(sameUrl(undefined, "https://a.com/x"), false);
  assert.equal(sameUrl("https://a.com/x", ""), false);
});
