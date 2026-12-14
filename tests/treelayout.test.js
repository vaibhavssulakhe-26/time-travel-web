import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { groupSessions, SESSION_GAP_MS, hostOf } from "../lib/treesessions.js";
import { layoutClusters, layoutSession, packBoxes, treeMode, SEMANTIC_ZOOM, viewRect, visibleClusters, CARD_W, CARD_H, PAD, HEAD, MAX_ROW } from "../lib/treelayout.js";
import { fitRect, fitToBounds, MIN_ZOOM, MAX_ZOOM } from "../lib/zoom.js";

const MIN = 60000;
const N = (id, t, extra = {}) => ({ id, time: t, url: `https://${extra.host || "a.example"}/${id}`, title: id, snippet: "", parentId: null, ...extra });
const ids = (s) => s.nodes.map((n) => n.id);

// ---------------- sessions
test("sessions: a gap of exactly 30 minutes stays together, one millisecond more splits", () => {
  const t0 = 1e12;
  const same = groupSessions([N("a", t0), N("b", t0 + SESSION_GAP_MS)]);
  assert.equal(same.length, 1);
  const split = groupSessions([N("a", t0), N("b", t0 + SESSION_GAP_MS + 1)]);
  assert.equal(split.length, 2);
  assert.deepEqual(split.map((s) => s.count), [1, 1]);
  assert.equal(groupSessions([N("a", t0), N("b", t0 + 10 * MIN)], 5 * MIN).length, 2); // custom threshold
});

test("sessions: pages connected by parent links always share a session, even across long gaps", () => {
  const t0 = 1e12, H = 3600000;
  const nodes = [N("a", t0), N("b", t0 + 5 * H, { parentId: "a" }), N("c", t0 + 20 * H, { parentId: "b" }), N("z", t0 + 21 * H)];
  const s = groupSessions(nodes);
  const withA = s.find((x) => ids(x).includes("a"));
  assert.deepEqual(ids(withA), ["a", "b", "c"]);
  assert.ok(!ids(withA).includes("z"), "a lone page is not glued to a linked group");
  // every link stays inside one session, for a messier set
  const many = Array.from({ length: 60 }, (_, i) => N("n" + i, t0 + i * 17 * MIN, { parentId: i % 3 === 0 || i === 0 ? null : "n" + Math.max(0, i - 1 - (i % 5)) }));
  const byNode = new Map();
  groupSessions(many).forEach((x) => x.nodes.forEach((n) => byNode.set(n.id, x.id)));
  for (const n of many) if (n.parentId) assert.equal(byNode.get(n.id), byNode.get(n.parentId), n.id);
  assert.equal(byNode.size, 60); // every page in exactly one session
});

test("sessions: lone pages and linked pages do not mix; consecutive lone pages stay as one loose session", () => {
  const t0 = 1e12;
  const nodes = [N("l1", t0), N("l2", t0 + MIN), N("l3", t0 + 2 * MIN), N("p", t0 + 3 * MIN), N("c", t0 + 4 * MIN, { parentId: "p" }), N("l4", t0 + 5 * MIN)];
  const s = groupSessions(nodes);
  const sets = s.map((x) => ids(x).join(",")).sort();
  assert.deepEqual(sets, ["l1,l2,l3", "l4", "p,c"].sort());
  // an isolated page after a connected group starts a new session
  assert.equal(s.find((x) => ids(x).includes("l4")).count, 1);
});

test("sessions: output fields, newest first, top domain, deterministic, nothing invented or changed", () => {
  const t0 = 1e12;
  const nodes = [N("a", t0, { host: "x.example" }), N("b", t0 + MIN, { host: "y.example" }), N("c", t0 + 2 * MIN, { host: "y.example" }), N("d", t0 + 10 * 3600000, { host: "z.example" })];
  const before = JSON.stringify(nodes);
  const s = groupSessions(nodes);
  assert.equal(JSON.stringify(nodes), before); // input untouched
  assert.deepEqual(s.map((x) => x.topDomain), ["z.example", "y.example"]);
  assert.deepEqual(s.map((x) => x.count), [1, 3]);
  const x = s[1];
  assert.deepEqual([x.start, x.end, x.id], [t0, t0 + 2 * MIN, "s-a"]);
  assert.deepEqual(groupSessions(nodes).map((q) => q.id), s.map((q) => q.id));
  assert.ok(s.every((q) => q.nodes.every((n) => n.parentId === null))); // no parent was added
  assert.equal(hostOf("hidden://x"), "hidden"); assert.deepEqual(groupSessions([]), []);
});

// ---------------- cluster layout
const box = (c) => ({ x: c.x, y: c.y, w: c.w, h: c.h });
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
function fixtureMixed() {
  const t0 = 1e12, H = 3600000, out = [];
  // 25 sessions: trees with branches, long chains, loose pages
  for (let s = 0; s < 25; s++) {
    const base = t0 + s * 5 * H;
    const size = 3 + (s % 11);
    for (let i = 0; i < size; i++) {
      const id = `s${s}-${i}`;
      let parentId = null;
      if (s % 3 === 0 && i > 0) parentId = `s${s}-${i % 4 === 0 ? 0 : i - 1}`;   // a tree with forks
      else if (s % 3 === 1 && i > 0) parentId = `s${s}-${i - 1}`;                    // a chain
      out.push(N(id, base + i * 2 * MIN, { parentId, host: `h${s % 5}.example` }));
    }
  }
  return out;
}

test("layout: no two cluster boxes overlap, and every card stays inside its own cluster", () => {
  const L = layoutClusters(fixtureMixed(), { aspect: 1.7 });
  assert.ok(L.clusters.length >= 20);
  for (let i = 0; i < L.clusters.length; i++) for (let j = i + 1; j < L.clusters.length; j++) assert.ok(!overlap(box(L.clusters[i]), box(L.clusters[j])), `${L.clusters[i].id} overlaps ${L.clusters[j].id}`);
  for (const c of L.clusters) for (const it of c.items) {
    assert.ok(it.x >= c.x + PAD - 1e-9 && it.x + CARD_W <= c.x + c.w - PAD + 1e-9, "card inside horizontally");
    assert.ok(it.y >= c.y + HEAD + PAD - 1e-9 && it.y + CARD_H <= c.y + c.h - PAD + 1e-9, "card inside vertically");
  }
  assert.ok(L.clusters.every((c) => c.x >= 0 && c.y >= 0 && c.x + c.w <= L.width + 1e-9 && c.y + c.h <= L.height + 1e-9));
  assert.equal(L.items.length, fixtureMixed().length);
  // no two cards overlap anywhere
  for (let i = 0; i < L.items.length; i++) for (let j = i + 1; j < L.items.length; j++) assert.ok(!overlap({ ...L.items[i], w: CARD_W, h: CARD_H }, { ...L.items[j], w: CARD_W, h: CARD_H }));
});

test("layout: inside a tree cluster depth is x (children right of parents), siblings stack, roots on the left", () => {
  const t0 = 1e12;
  const nodes = [N("r", t0), N("a", t0 + MIN, { parentId: "r" }), N("b", t0 + 2 * MIN, { parentId: "r" }), N("a1", t0 + 3 * MIN, { parentId: "a" }), N("b1", t0 + 4 * MIN, { parentId: "b" })];
  const L = layoutSession({ nodes });
  const at = Object.fromEntries(L.items.map((i) => [i.node.id, i]));
  assert.equal(at.r.col, 0);
  assert.ok(at.a.col === 1 && at.b.col === 1 && at.a1.col === 2 && at.b1.col === 2);
  assert.notEqual(at.a.row, at.b.row);                 // siblings are stacked
  assert.equal(at.r.row, at.a.row);                    // a parent shares the row of its first child
  for (const e of L.edges) assert.ok(at[e.to].col > at[e.from].col);
  assert.equal(L.edges.length, 4);
  assert.ok(L.edges.every((e) => e.confirmed === false)); // no confirmed label stored: shown as inferred (dashed)
  const conf = layoutSession({ nodes: [N("p", t0), N("c", t0 + MIN, { parentId: "p", parentConfidence: "confirmed" })] });
  assert.equal(conf.edges[0].confirmed, true);
});

test("layout: a session without branches is a horizontal chain wrapped every 8 cards", () => {
  const nodes = Array.from({ length: 20 }, (_, i) => N("c" + i, 1e12 + i * MIN, { parentId: i ? "c" + (i - 1) : null }));
  const L = layoutSession({ nodes });
  assert.equal(L.cols, MAX_ROW); assert.equal(L.rows, 3);
  assert.deepEqual(L.items.slice(0, 9).map((i) => [i.col, i.row]), [[0, 0], [1, 0], [2, 0], [3, 0], [4, 0], [5, 0], [6, 0], [7, 0], [0, 1]]);
  const short = layoutSession({ nodes: nodes.slice(0, 5) });
  assert.deepEqual([short.cols, short.rows], [5, 1]);
});

test("a fixture with no parent links at all (every page a root) is NOT drawn as one column", () => {
  const t0 = 1e12, H = 3600000;
  const nodes = Array.from({ length: 300 }, (_, i) => N("r" + i, t0 + Math.floor(i / 12) * 3 * H + (i % 12) * 2 * MIN, { host: `h${Math.floor(i / 12) % 7}.example` }));
  assert.ok(nodes.every((n) => n.parentId === null));
  const L = layoutClusters(nodes, { aspect: 1.7 });
  assert.equal(L.items.length, 300);
  assert.ok(L.clusters.length >= 20 && L.clusters.length <= 30, "grouped into sessions: " + L.clusters.length);
  assert.ok(new Set(L.items.map((i) => i.x)).size >= 8, "many distinct columns");
  assert.ok(L.width > L.height * 0.8, `wide enough, not a tall strip: ${L.width} x ${L.height}`);
  assert.ok(L.height < 300 * (CARD_H + 30) / 6, "far shorter than one column of 300 cards");
  const xs = new Set(L.clusters.map((c) => Math.round(c.x)));
  assert.ok(xs.size >= 3, "clusters are spread over several grid columns");
  // newest cluster comes first (top-left)
  assert.equal(L.clusters[0].end, Math.max(...L.clusters.map((c) => c.end)));
});

test("packing: boxes never overlap, fill the width, and an oversize box still fits at x = 0", () => {
  const boxes = Array.from({ length: 80 }, (_, i) => ({ w: 200 + (i * 37) % 600, h: 150 + (i * 53) % 500 }));
  const pos = packBoxes(boxes, 2500, 40);
  for (let i = 0; i < boxes.length; i++) {
    assert.ok(pos[i].x >= 0 && pos[i].x + boxes[i].w <= 2500 + 1e-6);
    for (let j = i + 1; j < boxes.length; j++) assert.ok(!overlap({ ...pos[i], ...boxes[i] }, { ...pos[j], ...boxes[j] }), `${i} vs ${j}`);
  }
  const wide = packBoxes([{ w: 5000, h: 100 }, { w: 100, h: 100 }], 2000, 40);
  assert.equal(wide[0].x, 0);
  assert.deepEqual(packBoxes([], 100), []);
});

test("layout is deterministic and keeps single pages and empty input working", () => {
  const f = fixtureMixed();
  assert.deepEqual(layoutClusters(f).clusters.map((c) => [c.id, c.x, c.y]), layoutClusters([...f].reverse()).clusters.map((c) => [c.id, c.x, c.y]));
  const empty = layoutClusters([]);
  assert.deepEqual([empty.clusters.length, empty.width, empty.height], [0, 0, 0]);
  const one = layoutClusters([N("x", 1e12)]);
  assert.equal(one.clusters.length, 1); assert.equal(one.items.length, 1);
});

// ---------------- semantic zoom and culling
test("semantic zoom: bubbles below the threshold, cards at and above it", () => {
  assert.ok(SEMANTIC_ZOOM > MIN_ZOOM && SEMANTIC_ZOOM < 1);
  assert.equal(treeMode(SEMANTIC_ZOOM - 0.001), "bubbles");
  assert.equal(treeMode(SEMANTIC_ZOOM), "cards");
  assert.equal(treeMode(1), "cards"); assert.equal(treeMode(MIN_ZOOM), "bubbles"); assert.equal(treeMode(0.05), "bubbles");
});

test("Fit on 300 pages shows readable bubbles; zooming into one cluster shows its cards", () => {
  const t0 = 1e12, H = 3600000;
  const nodes = Array.from({ length: 300 }, (_, i) => N("r" + i, t0 + Math.floor(i / 12) * 3 * H + (i % 12) * 2 * MIN));
  const L = layoutClusters(nodes, { aspect: 1.78 });
  const v = fitToBounds(L.width, L.height, 1500, 840);
  assert.equal(treeMode(v.scale), "bubbles", "initial Fit shows bubbles, not 300 thumbnails");
  assert.ok(v.scale >= 0.12, "bubbles stay large enough to read: scale " + v.scale.toFixed(3));
  const c = L.clusters[0];
  assert.ok(c.w * v.scale >= 60, "a bubble is at least 60 px wide on screen: " + (c.w * v.scale).toFixed(0));
  const z = fitRect(c, 1500, 840, { pad: 48, minScale: SEMANTIC_ZOOM * 1.15, maxScale: 1.1 });
  assert.equal(treeMode(z.scale), "cards");
  assert.ok(z.scale <= MAX_ZOOM && z.scale >= SEMANTIC_ZOOM * 1.15);
  const cx = (c.x + c.w / 2) * z.scale + z.tx, cy = (c.y + c.h / 2) * z.scale + z.ty;
  assert.ok(Math.abs(cx - 750) < 1e-6 && Math.abs(cy - 420) < 1e-6, "the cluster is centred");
  assert.deepEqual(fitRect(null, 100, 100), { scale: 1, tx: 40, ty: 40 });
});

test("culling: only clusters inside the viewport are selected, the rest are left out", () => {
  const L = layoutClusters(fixtureMixed(), { aspect: 1.7 });
  const all = visibleClusters(L.clusters, { x: -1e6, y: -1e6, w: 2e6, h: 2e6 });
  assert.equal(all.length, L.clusters.length);
  const view = viewRect({ scale: 1, tx: 0, ty: 0 }, 1200, 700);
  const some = visibleClusters(L.clusters, view, 0);
  assert.ok(some.length > 0 && some.length < L.clusters.length, `${some.length} of ${L.clusters.length}`);
  for (const c of some) assert.ok(c.x < 1200 && c.y < 700);
  for (const c of L.clusters.filter((x) => !some.includes(x))) assert.ok(c.x >= 1200 || c.y >= 700 || c.x + c.w <= 0 || c.y + c.h <= 0);
  assert.deepEqual(viewRect({ scale: 0.5, tx: -100, ty: -50 }, 800, 400), { x: 200, y: 100, w: 1600, h: 800 });
  assert.equal(visibleClusters(L.clusters, { x: 1e9, y: 1e9, w: 10, h: 10 }).length, 0);
});

test("5,000 pages: sessions and layout finish quickly (Node timing only; it does not measure drawing)", () => {
  const t0 = 1e12, H = 3600000;
  const nodes = Array.from({ length: 5000 }, (_, i) => N("p" + i, t0 + Math.floor(i / 9) * 2 * H + (i % 9) * 3 * MIN, { host: `h${i % 40}.example`, parentId: i % 9 && i % 4 ? "p" + (i - 1) : null }));
  let t = performance.now();
  const sessions = groupSessions(nodes);
  const tS = performance.now() - t;
  t = performance.now();
  const L = layoutClusters(nodes, { aspect: 1.78 });
  const tL = performance.now() - t;
  t = performance.now();
  const vis = visibleClusters(L.clusters, viewRect({ scale: 0.4, tx: 0, ty: 0 }, 1600, 900), 600);
  const tV = performance.now() - t;
  console.log(`# perf tree 5000 pages: sessions ${tS.toFixed(0)} ms, full layout ${tL.toFixed(0)} ms (${L.clusters.length} clusters), culling ${tV.toFixed(1)} ms`);
  assert.equal(L.items.length, 5000);
  assert.equal(sessions.reduce((a, s) => a + s.count, 0), 5000);
  assert.ok(vis.length < L.clusters.length);
  assert.ok(tL < 5000 && tS < 2000);
});

// ---------------- wiring (static checks; the DOM itself is not verified here)
test("dashboard wiring: legend, bubbles, culling, click-to-zoom, accessible names, dark only", () => {
  const html = readFileSync(new URL("../dashboard.html", import.meta.url), "utf8");
  const js = readFileSync(new URL("../dashboard.js", import.meta.url), "utf8");
  const css = readFileSync(new URL("../dashboard.css", import.meta.url), "utf8");
  assert.match(html, /id="treeLegend"[^>]*>[\s\S]*?confirmed[\s\S]*?inferred/);
  assert.match(html, /id="bubbles"/);
  assert.match(js, /treeMode\(state\.scale\)/); assert.match(js, /visibleClusters\(T\.clusters, viewRect\(state/);
  assert.match(js, /e\.target\.closest\("\.bubble"\)[\s\S]{0,80}zoomToCluster/);
  assert.match(js, /b\.type = "button"/); assert.match(js, /aria-label", `\$\{clusterLabel\(c\)\}\. Zoom in/);
  assert.match(js, /"edge" \+ \(e\.confirmed \? "" : " inferred"\)/);
  assert.match(css, /\.edge\.inferred\s*\{\s*stroke-dasharray/);
  assert.match(js, /applyTransform\(true\)/); // animated; applyTransform() itself turns the animation off for reduced motion
  assert.match(js, /smooth && !reduceMotion\(\)/);
  assert.match(js, /card\.dataset\.id = n\.id/); // cards still carry the id the click handler uses to open the detail panel
  assert.ok(!/data-theme|light/i.test(css.slice(css.indexOf("/* Tree: session clusters"))));
});
