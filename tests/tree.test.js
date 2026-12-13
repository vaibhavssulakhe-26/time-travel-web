import test from "node:test";
import assert from "node:assert/strict";
import { limitNodes, groupByParent, layoutTree, signature, MAX_NODES } from "../lib/tree.js";

const N = (id, time, parentId = null, extra = {}) => ({ id, time, parentId, title: id, ...extra });

test("limitNodes keeps newest 300, oldest-first", () => {
  const nodes = Array.from({ length: 450 }, (_, i) => N("n" + i, i));
  const out = limitNodes(nodes);
  assert.equal(out.length, MAX_NODES);
  assert.equal(out[0].time, 150);
  assert.equal(out[out.length - 1].time, 449);
  assert.equal(limitNodes(nodes, 5).length, 5);
  assert.equal(limitNodes([]).length, 0);
});

test("groupByParent: roots, children, orphans become roots", () => {
  const { children, roots } = groupByParent([N("a", 1), N("b", 2, "a"), N("c", 3, "a"), N("o", 4, "gone"), N("s", 5, "s")]);
  assert.deepEqual(roots.map((r) => r.id), ["a", "o", "s"]);
  assert.deepEqual(children.get("a").map((k) => k.id), ["b", "c"]);
});

test("layout: chain shares a row and moves right", () => {
  const L = layoutTree([N("a", 1), N("b", 2, "a"), N("c", 3, "b")]);
  const m = Object.fromEntries(L.items.map((i) => [i.node.id, i]));
  assert.equal(m.a.row, m.b.row);
  assert.equal(m.b.row, m.c.row);
  assert.ok(m.a.x < m.b.x && m.b.x < m.c.x);
  assert.equal(L.edges.length, 2);
});

test("layout: branches and separate roots get separate rows", () => {
  const L = layoutTree([N("a", 1), N("b", 2, "a"), N("c", 3, "a"), N("r", 4)]);
  const rows = new Set(L.items.map((i) => i.row));
  assert.equal(rows.size, 3); // a/b share, c, r
  const m = Object.fromEntries(L.items.map((i) => [i.node.id, i]));
  assert.ok(m.c.x > m.a.x);
  assert.ok(m.r.x >= m.c.x, "newer root is not left of older nodes");
});

test("layout: no two cards share a cell, deterministic, cycle-safe", () => {
  const nodes = [N("a", 1, "c"), N("b", 2, "a"), N("c", 3, "b"), N("d", 4), N("e", 5, "d"), N("f", 6, "d")];
  const L1 = layoutTree(nodes);
  const L2 = layoutTree([...nodes].reverse());
  const cells = new Set(L1.items.map((i) => i.col + "," + i.row));
  assert.equal(cells.size, nodes.length);
  assert.equal(L1.items.length, nodes.length);
  assert.deepEqual(L1.items.map((i) => [i.node.id, i.x, i.y]), L2.items.map((i) => [i.node.id, i.x, i.y]));
});

test("layout: empty input", () => {
  const L = layoutTree([]);
  assert.deepEqual([L.items.length, L.width, L.height], [0, 0, 0]);
});

test("signature changes only when data changes", () => {
  const a = [N("a", 1), N("b", 2, "a", { shotStatus: "skipped: tab not active", hasShot: false })];
  assert.equal(signature(a), signature(a.map((n) => ({ ...n }))));
  const b = [a[0], { ...a[1], shotStatus: "captured (late)", hasShot: true }];
  assert.notEqual(signature(a), signature(b));
  assert.notEqual(signature(a), signature(a.slice(0, 1)));
});

import { fitView } from "../lib/tree.js";
test("fitView never goes below 25% and shows the newest end", () => {
  const f = fitView(20000, 300, 1000, 600);
  assert.equal(f.scale, 0.25);
  assert.ok(f.tx < 0, "wide tree is panned to the right (newest) end");
  assert.equal(f.tx, 1000 - 20000 * 0.25 - 30);
  const tall = fitView(500, 40000, 1000, 600);
  assert.equal(tall.scale, 0.25);
  assert.equal(tall.ty, 600 - 40000 * 0.25 - 30);
});
test("fitView centres a small tree and handles empty", () => {
  const f = fitView(400, 200, 1000, 600);
  assert.equal(f.scale, 1);
  assert.equal(f.tx, 300);
  assert.equal(f.ty, 200);
  assert.deepEqual(fitView(0, 0, 1000, 600), { scale: 1, tx: 30, ty: 30 });
});
