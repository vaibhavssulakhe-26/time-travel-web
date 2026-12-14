import test from "node:test";
import assert from "node:assert/strict";
import { resolveParent, safeParent, parentConfidenceOf, OPENER_TTL_MS } from "../lib/parent.js";
import { planDelete } from "../lib/delete.js";
import { groupByParent } from "../lib/tree.js";

// A tiny browser simulator that mirrors background.js: per-tab state only, never the active tab.
function sim() {
  const nodes = [], tabLast = {}, tabOpener = {};
  let t = 1000, n = 0;
  const api = {
    nodes, tabLast,
    open(tabId, fromTab) { // onCreatedNavigationTarget
      const src = tabLast[fromTab];
      tabOpener[tabId] = { sourceTabId: fromTab, nodeId: src ? src.id : null, at: t };
    },
    visit(tabId, url, transitionType = "link", qualifiers = [], dt = 5000) {
      t += dt;
      const id = "n" + ++n;
      const byId = new Map(nodes.map((x) => [x.id, x]));
      const r = resolveParent({ url, last: tabLast[tabId] || null, opener: tabOpener[tabId] || null, transitionType, qualifiers, now: t, navAt: t, nodeId: id, byId });
      if (!r.createNode) { tabLast[tabId] = { ...tabLast[tabId], at: t }; return { ...r, id: r.updateNodeId }; }
      const node = { id, url, time: t, parentId: r.parentId, parentConfidence: r.parentConfidence, navType: r.navType, tabId };
      nodes.push(node);
      tabLast[tabId] = { id, url, at: t, parentId: r.parentId, parentConfidence: r.parentConfidence };
      delete tabOpener[tabId];
      return node;
    },
    switchTab() { t += 1000; }, // activating a tab changes nothing
  };
  return api;
}
const noCycle = (nodes) => {
  const by = new Map(nodes.map((x) => [x.id, x]));
  for (const x of nodes) {
    const seen = new Set();
    for (let c = x.id; c; c = by.get(c)?.parentId) { assert.ok(!seen.has(c), "cycle at " + x.id); seen.add(c); }
    assert.notEqual(x.parentId, x.id);
  }
};

test("one tab with 3 sequential link pages forms a confirmed chain", () => {
  const s = sim();
  s.visit(1, "https://a.com/", "typed");
  const b = s.visit(1, "https://a.com/b");
  const c = s.visit(1, "https://a.com/c");
  assert.equal(s.nodes[0].parentId, null);
  assert.equal(s.nodes[0].parentConfidence, "unknown");
  assert.equal(b.parentId, "n1"); assert.equal(b.parentConfidence, "confirmed");
  assert.equal(c.parentId, "n2"); assert.equal(c.parentConfidence, "confirmed");
  noCycle(s.nodes);
});

test("one parent opening 2 child tabs", () => {
  const s = sim();
  s.visit(1, "https://p.com/", "typed");
  s.open(2, 1); s.open(3, 1);
  const a = s.visit(2, "https://p.com/x"), b = s.visit(3, "https://p.com/y");
  assert.equal(a.parentId, "n1"); assert.equal(b.parentId, "n1");
  assert.equal(a.parentConfidence, "confirmed"); assert.equal(a.navType, "new_tab");
});

test("one parent opening 5 child tabs: all siblings, none chained", () => {
  const s = sim();
  s.visit(1, "https://p.com/", "typed");
  for (let i = 2; i <= 6; i++) s.open(i, 1);
  for (let i = 2; i <= 6; i++) s.visit(i, "https://p.com/k" + i);
  const kids = s.nodes.filter((x) => x.parentId === "n1");
  assert.equal(kids.length, 5);
  assert.equal(groupByParent(s.nodes).children.get("n1").length, 5);
  noCycle(s.nodes);
});

test("nested branches: a child tab opens its own child", () => {
  const s = sim();
  s.visit(1, "https://p.com/", "typed");
  s.open(2, 1); const c = s.visit(2, "https://p.com/c");
  s.open(3, 2); const g = s.visit(3, "https://p.com/g");
  const c2 = s.visit(2, "https://p.com/c2");
  assert.equal(g.parentId, c.id);
  assert.equal(c2.parentId, c.id); // tab 2 continues from its own latest node
  noCycle(s.nodes);
});

test("tab switching never changes an existing parent or the next parent", () => {
  const s = sim();
  s.visit(1, "https://a.com/", "typed"); s.visit(2, "https://b.com/", "typed");
  const before = JSON.stringify(s.nodes.map((x) => [x.id, x.parentId]));
  s.switchTab(); s.switchTab();
  assert.equal(JSON.stringify(s.nodes.map((x) => [x.id, x.parentId])), before);
  const a2 = s.visit(1, "https://a.com/2"); // tab 1 continues from tab 1, not from tab 2
  assert.equal(a2.parentId, "n1");
  const b2 = s.visit(2, "https://b.com/2");
  assert.equal(b2.parentId, "n2");
});

test("reopening an old tab (new tab id, no opener) is a separate root", () => {
  const s = sim();
  s.visit(1, "https://a.com/", "typed"); s.visit(1, "https://a.com/x");
  const r = s.visit(9, "https://a.com/x", "link", ["forward_back"], 600000); // no last, no opener
  assert.equal(r.parentId, null); assert.equal(r.parentConfidence, "unknown");
});

test("revisit of the same URL later creates a new node (no merge, no a->a)", () => {
  const s = sim();
  s.visit(1, "https://a.com/", "typed"); s.visit(1, "https://a.com/x");
  const again = s.visit(1, "https://a.com/x", "link", [], 120000);
  assert.equal(s.nodes.length, 3);
  assert.notEqual(again.id, "n2");
  assert.equal(again.parentId, "n1"); // the old node's parent, not itself
  assert.equal(again.parentConfidence, "inferred");
  // typed revisit is a new root
  const typed = s.visit(1, "https://a.com/x", "typed", [], 120000);
  assert.equal(typed.parentId, null); assert.equal(s.nodes.length, 4);
});

test("reload of the same URL creates no node, even after the dedupe window", () => {
  const s = sim();
  s.visit(1, "https://a.com/", "typed"); s.visit(1, "https://a.com/x");
  const r = s.visit(1, "https://a.com/x#top", "reload", [], 600000);
  assert.equal(r.navType, "reload"); assert.equal(r.createNode, false);
  assert.equal(s.nodes.length, 2);
  // without commit info, a quick re-render is also ignored
  assert.equal(s.visit(1, "https://a.com/x", null, [], 1000).createNode, false);
  assert.equal(s.nodes.length, 2);
});

test("bookmark, typed, address-bar search and external launch are unknown roots", () => {
  const s = sim();
  s.visit(1, "https://a.com/", "typed");
  for (const [type, nav] of [["auto_bookmark", "bookmark"], ["typed", "typed"], ["generated", "search"], ["keyword", "search"], ["start_page", "external"]]) {
    const n = s.visit(1, "https://z.com/" + type, type);
    assert.equal(n.parentId, null, type); assert.equal(n.parentConfidence, "unknown"); assert.equal(n.navType, nav);
  }
  const ext = resolveParent({ url: "https://q.com/", last: null, transitionType: "link", now: 5 });
  assert.deepEqual([ext.parentId, ext.parentConfidence, ext.navType], [null, "unknown", "external"]);
});

test("opener signal expires after 60 s and is judged at navigation time", () => {
  const op = { nodeId: "p", at: 1000 };
  const base = { url: "https://a.com/", last: null, opener: op, transitionType: "link" };
  assert.equal(resolveParent({ ...base, now: 1000 + OPENER_TTL_MS }).parentId, "p");
  assert.equal(resolveParent({ ...base, now: 1000 + OPENER_TTL_MS + 1 }).parentId, null);
  assert.equal(resolveParent({ ...base, now: 999999, navAt: 5000 }).parentId, "p"); // commit was early, recording was late
  assert.equal(resolveParent({ ...base, transitionType: "typed", now: 2000 }).parentId, null);
});

test("legacy path: no transition info is inferred; old nodes count as inferred", () => {
  const r = resolveParent({ url: "https://a.com/b", last: { id: "a", url: "https://a.com/", at: 0, parentId: null }, now: 99999 });
  assert.deepEqual([r.parentId, r.parentConfidence], ["a", "inferred"]);
  assert.equal(parentConfidenceOf({ parentId: "x" }), "inferred");
  assert.equal(parentConfidenceOf({ parentId: null }), "unknown");
  assert.equal(parentConfidenceOf({ parentId: "x", parentConfidence: "confirmed" }), "confirmed");
});

test("self-parent and cycles are refused", () => {
  const byId = new Map([["a", { id: "a", parentId: null }], ["b", { id: "b", parentId: "a" }]]);
  assert.equal(safeParent("x", "x", byId), false);
  assert.equal(safeParent("b", "a", byId), false); // b is below a
  assert.equal(safeParent("a", "b", byId), true);
  const r = resolveParent({ url: "https://u/", last: { id: "n", url: "https://v/", at: 0 }, transitionType: "link", nodeId: "n", now: 5 });
  assert.equal(r.parentId, null);
});

test("deleting a parent re-parents its children: no orphans, no cycles, lower confidence", () => {
  const s = sim();
  s.visit(1, "https://p.com/", "typed");
  s.open(2, 1); s.visit(2, "https://p.com/m");
  s.open(3, 2); s.visit(3, "https://p.com/c1");
  s.open(4, 2); s.visit(4, "https://p.com/c2");
  const plan = planDelete(s.nodes, "n2");
  assert.deepEqual(plan.patches.map((p) => p.parentId), ["n1", "n1"]);
  let rest = s.nodes.filter((x) => x.id !== plan.remove).map((x) => {
    const p = plan.patches.find((q) => q.id === x.id);
    return p ? { ...x, parentId: p.parentId, parentConfidence: p.parentId ? "inferred" : "unknown" } : x;
  });
  const ids = new Set(rest.map((x) => x.id));
  for (const x of rest) assert.ok(!x.parentId || ids.has(x.parentId), "orphan " + x.id);
  noCycle(rest);
  assert.equal(groupByParent(rest).roots.length, 1);
  // deleting the root makes children roots
  const p2 = planDelete(rest, "n1");
  assert.ok(p2.patches.every((p) => p.parentId === null));
});
