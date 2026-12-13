import test from "node:test";
import assert from "node:assert/strict";
import { limitNodes, layoutTree, signature, fitView, MAX_NODES } from "../lib/tree.js";
import { buildFlow, flowGeometry } from "../lib/flow.js";
import { planDelete } from "../lib/delete.js";
import { rankHybrid, tokenize } from "../lib/search.js";

// Synthetic archive: chains with branches, deterministic.
export function synth(n, t0 = 1.7e12) {
  return Array.from({ length: n }, (_, i) => ({
    id: "n" + i, time: t0 + i * 600000, parentId: i === 0 ? null : i % 9 === 0 ? "n" + Math.max(0, i - 4) : "n" + (i - 1),
    title: `Synthetic page ${i} about ${["books", "hiking", "bread", "tomatoes", "laptops"][i % 5]}`,
    url: `https://site${i % 40}.example/p/${i}`, snippet: "words ".repeat(20) + i, hasShot: false,
  }));
}

for (const N of [0, 1, 2, 5000]) {
  test(`views' data paths handle ${N} nodes without errors`, () => {
    const all = synth(N);
    const shown = limitNodes(all);
    assert.equal(shown.length, Math.min(N, MAX_NODES)); // capped, the UI says "Showing the latest 300 of N"
    const L = layoutTree(shown);
    assert.equal(L.items.length, shown.length);
    assert.ok(Number.isFinite(L.width) && Number.isFinite(L.height));
    const f = fitView(L.width, L.height, 1200, 700);
    assert.ok(f.scale >= 0.25 && f.scale <= 2.5 && Number.isFinite(f.tx) && Number.isFinite(f.ty));
    assert.ok(typeof signature(shown) === "string");
    const strip = shown.slice(-60);
    const flow = buildFlow(strip);
    const g = flowGeometry(flow, strip.length);
    assert.ok(g);
  });
}

test("deleting a node in a 5000-node archive re-parents children and stays consistent", () => {
  const all = synth(5000);
  const plan = planDelete(all, "n2500");
  assert.equal(plan.remove, "n2500");
  assert.ok(plan.patches.length >= 1);
  assert.ok(plan.patches.every((p) => p.parentId === "n2499"));
  assert.deepEqual(planDelete([], "x"), { remove: null, patches: [] });
});

test("search over 5000 nodes returns quickly and respects the limit", () => {
  const all = synth(5000);
  const r = rankHybrid({ nodes: all, vectors: null, queryVec: null, query: "bread tomatoes", limit: 5 });
  assert.equal(r.length, 5);
  assert.ok(tokenize("bread tomatoes").length === 2);
});

test("5000 nodes: keyword and hybrid search stay well inside a loose time bound (Node, not browser)", () => {
  const all = synth(5000);
  const vecs = new Map(all.map((n, i) => [n.id, Float32Array.from({ length: 128 }, (_, k) => Math.sin(i + k))]));
  const q = Float32Array.from({ length: 128 }, (_, k) => Math.cos(k));
  let t0 = performance.now();
  rankHybrid({ nodes: all, vectors: null, queryVec: null, query: "bread tomatoes" });
  assert.ok(performance.now() - t0 < 1500, "keyword search too slow");
  t0 = performance.now();
  rankHybrid({ nodes: all, vectors: vecs, queryVec: q, query: "bread tomatoes" });
  assert.ok(performance.now() - t0 < 3000, "hybrid search too slow");
});
