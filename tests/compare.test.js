import test from "node:test";
import assert from "node:assert/strict";
import { ancestorChain, branchPaths, timeGap, sameDomain, keywords, compareKeywords, pathEdges } from "../lib/compare.js";

const M = (...ns) => new Map(ns.map((n) => [n.id, n]));
const N = (id, parentId = null, extra = {}) => ({ id, parentId, time: 0, ...extra });

test("ancestorChain: normal, missing parent, cycle, unknown", () => {
  const m = M(N("a"), N("b", "a"), N("c", "b"));
  assert.deepEqual(ancestorChain("c", m), { chain: ["c", "b", "a"], end: "root" });
  assert.deepEqual(ancestorChain("x", m), { chain: [], end: "unknown" });
  const orphan = M(N("b", "gone"));
  assert.deepEqual(ancestorChain("b", orphan), { chain: ["b"], end: "missing" });
  const cyc = M(N("a", "b"), N("b", "a"), N("s", "s"));
  assert.deepEqual(ancestorChain("a", cyc), { chain: ["a", "b"], end: "cycle" });
  assert.deepEqual(ancestorChain("s", cyc).chain, ["s"]);
});

test("branchPaths: siblings, ancestor, same node, different branches", () => {
  const m = M(N("r"), N("a", "r"), N("b", "r"), N("a2", "a"), N("z"), N("o", "gone"));
  assert.deepEqual(branchPaths("a2", "b", m), { lca: "r", pathA: ["r", "a", "a2"], pathB: ["r", "b"] });
  assert.deepEqual(branchPaths("r", "a2", m), { lca: "r", pathA: ["r"], pathB: ["r", "a", "a2"] });
  assert.deepEqual(branchPaths("a", "a", m), { lca: "a", pathA: ["a"], pathB: ["a"] });
  assert.equal(branchPaths("z", "a", m).lca, null);
  assert.equal(branchPaths("o", "a", m).lca, null);
  assert.equal(branchPaths("nope", "a", m).lca, null);
});

test("branchPaths survives cycles and finds ancestors beyond any rendered limit", () => {
  const nodes = [N("n0")];
  for (let i = 1; i < 500; i++) nodes.push(N("n" + i, "n" + (i - 1)));
  const m = M(...nodes);
  const r = branchPaths("n499", "n10", m);
  assert.equal(r.lca, "n10");
  assert.equal(r.pathA.length, 490);
  const cyc = M(N("a", "b"), N("b", "a"));
  assert.ok(["a", "b"].includes(branchPaths("a", "b", cyc).lca));
});

test("timeGap", () => {
  assert.equal(timeGap(0, 30000).text, "under a minute");
  assert.deepEqual(timeGap(0, 90 * 60000), { ms: 5400000, text: "1 hour 30 minutes", order: "after" });
  assert.equal(timeGap(3 * 86400000 + 3600000, 0).text, "3 days 1 hour");
  assert.equal(timeGap(3 * 86400000 + 3600000, 0).order, "before");
  assert.equal(timeGap(5, 5).order, "same");
  assert.equal(timeGap(undefined, NaN).text, "unknown");
});

test("sameDomain", () => {
  assert.equal(sameDomain("https://www.a.com/x", "http://a.com/y"), true);
  assert.equal(sameDomain("https://a.com", "https://b.com"), false);
  assert.equal(sameDomain("junk", "junk"), false);
});

test("keywords and compareKeywords", () => {
  assert.deepEqual([...keywords("The Quick brown fox and the 2024 fox")], ["quick", "brown", "fox"]);
  assert.equal(keywords(null).size, 0);
  const r = compareKeywords({ title: "Rust async guide", snippet: "tokio runtime" }, { title: "Async Python", snippet: "asyncio guide" });
  assert.deepEqual(r.shared, ["async", "guide"]);
  assert.deepEqual(r.onlyA, ["rust", "tokio", "runtime"]);
  assert.deepEqual(r.onlyB, ["python", "asyncio"]);
});

test("pathEdges", () => {
  assert.deepEqual(pathEdges(["a", "b", "c"]), ["a>b", "b>c"]);
  assert.deepEqual(pathEdges(["a"]), []);
});
