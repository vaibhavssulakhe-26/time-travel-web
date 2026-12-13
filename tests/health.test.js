import test from "node:test";
import assert from "node:assert/strict";
import { evalPermissions, evalPing, evalIdb, evalStorage, evalContentScript, evalProvider, evalScreenshotPermission, liveCaptureSkipped, evalData, summarize, formatReport, chromeMajor } from "../lib/health.js";

const good = { permissions: ["storage", "tabs", "webNavigation"], origins: ["http://*/*", "https://*/*"] };

test("permissions: pass, fail with the missing list, note extras", () => {
  assert.equal(evalPermissions(good).status, "PASS");
  const f = evalPermissions({ permissions: ["storage"], origins: ["https://*/*"] });
  assert.equal(f.status, "FAIL");
  assert.match(f.detail, /tabs/); assert.match(f.detail, /webNavigation/); assert.match(f.detail, /access to http sites/);
  assert.ok(f.hint);
  assert.match(evalPermissions({ ...good, permissions: [...good.permissions, "cookies"] }).detail, /unexpected extra: cookies/);
  assert.equal(evalPermissions({ ...good, permissions: [...good.permissions, "history"] }).status, "PASS");
  assert.equal(evalPermissions(null).status, "FAIL");
});
test("service worker, idb, storage", () => {
  assert.equal(evalPing({ ok: true }).status, "PASS");
  assert.equal(evalPing(null).status, "FAIL");
  assert.match(evalPing({ error: "timeout" }).detail, /timeout/);
  assert.equal(evalIdb({ ok: true }).status, "PASS");
  assert.match(evalIdb({ ok: false, step: "write" }).detail, /write/);
  assert.equal(evalStorage({ local: { ok: true }, session: { ok: true } }).status, "PASS");
  const s = evalStorage({ local: { ok: true }, session: { ok: false } });
  assert.equal(s.status, "FAIL"); assert.match(s.detail, /session/);
});
test("content script: SKIP without a tab, FAIL with a reload hint", () => {
  assert.equal(evalContentScript({ noTab: true }).status, "SKIP");
  assert.equal(evalContentScript({ ok: true }).status, "PASS");
  const f = evalContentScript({ error: "x" });
  assert.equal(f.status, "FAIL"); assert.match(f.hint, /Reload that tab/);
});
test("provider reuses the Test connection result", () => {
  assert.equal(evalProvider({ ok: true, dims: 768 }).status, "PASS");
  const f = evalProvider({ ok: false, message: "Model missing: run  ollama pull nomic-embed-text  once, then test again." });
  assert.equal(f.status, "FAIL"); assert.match(f.detail, /ollama pull/);
  assert.equal(evalProvider(null).status, "SKIP");
});
test("screenshot permission and skipped live capture", () => {
  assert.equal(evalScreenshotPermission(good).status, "PASS");
  assert.equal(evalScreenshotPermission({ origins: [] }).status, "FAIL");
  assert.equal(liveCaptureSkipped().status, "SKIP");
});
test("data checks: counts, vectors versus nodes, versions", () => {
  const base = { nodes: 10, vectorsForModel: 10, vectorsTotal: 10, usage: 5e6, quota: 5e9, version: "0.1.0", chromeMajor: 130, aiOn: true };
  const st = (c) => Object.fromEntries(evalData(c).map((x) => [x.id, x.status]));
  assert.deepEqual(st(base), { nodes: "PASS", vectors: "PASS", estimate: "PASS", version: "PASS" });
  assert.equal(st({ ...base, vectorsForModel: 4 }).vectors, "SKIP");
  assert.equal(st({ ...base, vectorsTotal: 12 }).vectors, "FAIL");
  assert.equal(st({ ...base, nodes: 0, vectorsForModel: 0, vectorsTotal: 0 }).vectors, "SKIP");
  assert.equal(st({ ...base, usage: null }).estimate, "SKIP");
  assert.equal(st({ ...base, chromeMajor: 100 }).version, "FAIL");
  assert.equal(chromeMajor("Mozilla/5.0 Chrome/131.0.0.0 Safari/537.36"), 131);
  assert.equal(chromeMajor(""), 0);
});
test("report is plain text with no URLs or keys, and summary counts", () => {
  const rs = [evalPing({ ok: true }), evalProvider({ ok: false, message: "failed at https://secret.example/x with Bearer abc123" }), liveCaptureSkipped()];
  const txt = formatReport(rs, 0);
  assert.ok(!/secret\.example|abc123|https?:\/\//.test(txt), txt);
  assert.match(txt, /\[PASS\] Service worker/); assert.match(txt, /fix: /);
  assert.deepEqual([summarize(rs).PASS, summarize(rs).FAIL, summarize(rs).SKIP], [1, 1, 1]);
});
