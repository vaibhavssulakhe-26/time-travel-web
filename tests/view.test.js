import test from "node:test";
import assert from "node:assert/strict";
import { sourceFilter, sourceLabel, normalizeSource, maskNode, maskAll, isMasked, realUrl, HIDDEN_TITLE } from "../lib/view.js";
import { enterDemo, exitDemo, sanitizeDemo, planSamples, newestId, NO_DEMO } from "../lib/demo.js";
import { rankHybrid } from "../lib/search.js";

const mine = { id: "m1", url: "https://secret.example/a", title: "My bank notes", snippet: "private words", time: 5, hasShot: true, sample: false };
const imp = { id: "i1", url: "https://x.example/", title: "Imported", snippet: "", time: 4, imported: true, sample: false };
const smp = { id: "s1", url: "https://bookshop.example/b", title: "Sample book", snippet: "novel", time: 6, hasShot: false, sample: true };
const all = [mine, imp, smp];

test("source filter: All, Mine (recorded and imported), Sample", () => {
  assert.equal(sourceFilter(all, "all").length, 3);
  assert.deepEqual(sourceFilter(all, "mine").map((n) => n.id), ["m1", "i1"]);
  assert.deepEqual(sourceFilter(all, "sample").map((n) => n.id), ["s1"]);
  assert.equal(sourceFilter(all, "junk").length, 3);
  assert.equal(normalizeSource(undefined), "all");
  assert.deepEqual(sourceFilter([], "mine"), []);
});
test("label is empty for All and clear otherwise", () => {
  assert.equal(sourceLabel("all"), "");
  assert.match(sourceLabel("mine"), /only my pages/);
  assert.match(sourceLabel("sample"), /SAMPLE/);
});
test("filtered nodes feed search, including vector search, only from that source", () => {
  const vectors = new Map(all.map((n, i) => [n.id, Float32Array.from([1, i])]));
  const r = rankHybrid({ nodes: sourceFilter(all, "sample"), vectors, queryVec: Float32Array.from([1, 0]), query: "book", limit: 5 });
  assert.deepEqual(r.map((x) => x.node.id), ["s1"]);
});
test("mask hides title, url, snippet and screenshot of Mine only", () => {
  const m = maskNode(mine, true);
  assert.equal(m.title, HIDDEN_TITLE);
  assert.ok(!JSON.stringify(m).includes("secret.example") && !JSON.stringify(m).includes("private words") && !JSON.stringify(m).includes("bank"));
  assert.equal(m.hasShot, false);
  assert.equal(m.id, "m1"); assert.equal(m.time, 5);
  assert.equal(maskNode(smp, true), smp);
  assert.equal(maskNode(mine, false), mine);
  assert.equal(maskAll(all, false), all);
  assert.deepEqual(maskAll(all, true).map((n) => n.title), [HIDDEN_TITLE, HIDDEN_TITLE, "Sample book"]);
  assert.equal(isMasked(mine, true), true); assert.equal(isMasked(smp, true), false);
});
test("masked url can be resolved on purpose; normal urls pass through", () => {
  const byId = new Map(all.map((n) => [n.id, n]));
  assert.equal(realUrl(maskNode(mine, true).url, byId), "https://secret.example/a");
  assert.equal(realUrl("https://a.com/", byId), "https://a.com/");
  assert.equal(realUrl("hidden://gone", byId), null);
});
test("demo: enter saves previous source and layout, exit restores them", () => {
  const e = enterDemo(NO_DEMO, { source: "mine", layout: "flow" });
  assert.deepEqual(e.apply, { source: "sample", layout: "flow" });
  assert.deepEqual(e.demo, { active: true, prev: { source: "mine", layout: "flow" } });
  const again = enterDemo(e.demo, { source: "sample", layout: "flow" }); // pressed twice
  assert.deepEqual(again.demo.prev, { source: "mine", layout: "flow" });
  const x = exitDemo(again.demo);
  assert.deepEqual(x.apply, { source: "mine", layout: "flow" });
  assert.deepEqual(x.demo, NO_DEMO);
  assert.equal(exitDemo(NO_DEMO).apply, null);
  assert.deepEqual(sanitizeDemo({ active: true, prev: { source: "x", layout: "y" } }).prev, { source: "all", layout: "flow" });
  assert.deepEqual(sanitizeDemo("junk"), NO_DEMO);
  assert.equal(enterDemo(NO_DEMO, { source: "mine", layout: "zig" }).demo.prev.layout, "flow"); // an unknown layout is saved as flow
  assert.equal(enterDemo(NO_DEMO, { source: "mine", layout: "arc" }).demo.prev.layout, "flow"); // an old layout is saved as flow
});
test("sample plan replaces only sample nodes and never touches mine; dates follow now", () => {
  const p = planSamples([mine, imp, { ...smp, id: "sample-0-0" }], Date.UTC(2027, 0, 1));
  assert.deepEqual(p.removeIds, ["sample-0-0"]);
  assert.ok(p.add.every((n) => n.sample === true));
  assert.ok(new Set(p.add.map((n) => n.id)).size === p.add.length);
  assert.ok(p.add.every((n) => n.time < Date.UTC(2027, 0, 1)));
  assert.equal(newestId(p.add), p.add.reduce((a, b) => (b.time > a.time ? b : a)).id);
  assert.equal(newestId([]), null);
});
