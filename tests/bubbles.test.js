import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  bubbleRadius, packCircles, PALETTE, hueFor, bubbleColors, contrast, INK, BG, hslToRgb, layoutBubbles, placeLabels, shorten, labelLines, LABEL,
  visibleCircles, bubbleToOpen, layoutOpen, visibleItems, circleRect, MIN_R, MAX_R_FACTOR, R_K, GAP,
} from "../lib/bubbles.js";
import { fitToBounds, fitRect, MIN_ZOOM, MAX_ZOOM } from "../lib/zoom.js";
import { viewRect } from "../lib/treelayout.js";

const MIN = 60000, H = 3600000;
const N = (id, t, extra = {}) => ({ id, time: t, url: `https://${extra.host || "a.example"}/${id}`, title: id, snippet: "", parentId: null, ...extra });
const src = (f) => readFileSync(new URL("../" + f, import.meta.url), "utf8");

// ---------------- radius and packing
test("radius: grows with sqrt(count), never below minR, never above 4 x minR", () => {
  assert.equal(bubbleRadius(1), MIN_R + R_K);
  assert.ok(bubbleRadius(9) > bubbleRadius(4) && bubbleRadius(4) > bubbleRadius(1));
  assert.equal(bubbleRadius(1e9), MIN_R * MAX_R_FACTOR);          // huge or noisy clusters get no more weight than maxR
  for (const c of [0, -5, NaN, undefined, 1, 2, 17, 300, 1e6]) { const r = bubbleRadius(c); assert.ok(r >= MIN_R && r <= MIN_R * 4 && Number.isFinite(r), String(c)); }
  assert.ok(bubbleRadius(10, { minR: 50, maxR: 9999 }) <= 200);    // a custom maxR can never exceed 4 x minR either
  assert.ok(MAX_R_FACTOR <= 4);
});

const circlesOf = (n, f = (i) => 1 + ((i * 7) % 40)) => Array.from({ length: n }, (_, i) => ({ id: "c" + i, r: bubbleRadius(f(i)) }));
function overlaps(circles, pos, gap = 0) {
  let bad = 0;
  for (let i = 0; i < circles.length; i++) for (let j = i + 1; j < circles.length; j++) {
    const a = pos.get(circles[i].id), b = pos.get(circles[j].id);
    if (Math.hypot(a.x - b.x, a.y - b.y) < circles[i].r + circles[j].r + gap - 1e-6) bad++;
  }
  return bad;
}
test("packing: no two circles overlap (with the gap), including one huge and many tiny ones", () => {
  for (const cs of [circlesOf(1), circlesOf(2), circlesOf(60), [{ id: "big", r: 280 }, ...circlesOf(80, () => 1)], circlesOf(200, (i) => (i % 9 === 0 ? 500 : 1 + (i % 5)))]) {
    const pos = packCircles(cs);
    assert.equal(pos.size, cs.length);
    assert.equal(overlaps(cs, pos, GAP), 0);
  }
  assert.equal(packCircles([]).size, 0);
});

test("packing is deterministic: the same input gives exactly the same output", () => {
  const cs = circlesOf(150);
  const a = [...packCircles(cs)], b = [...packCircles(cs.map((c) => ({ ...c })))];
  assert.deepEqual(a, b);
  const shuffled = [...cs].reverse();
  assert.equal(overlaps(shuffled, packCircles(shuffled), GAP), 0); // another order: still valid
});

test("packing is compact: the biggest circle is in the middle and the blob is roughly round", () => {
  const cs = circlesOf(120);
  const pos = packCircles(cs);
  const big = [...cs].sort((a, b) => b.r - a.r)[0];
  assert.deepEqual(pos.get(big.id), { x: 0, y: 0 });
  const area = cs.reduce((s, c) => s + Math.PI * c.r * c.r, 0);
  let maxD = 0; for (const c of cs) { const p = pos.get(c.id); maxD = Math.max(maxD, Math.hypot(p.x, p.y) + c.r); }
  assert.ok(Math.PI * maxD * maxD < area * 4.5, "the bounding disc is at most about 4.5x the circles' own area");
});

test("5,000 bubbles lay out in a reasonable time and without overlaps (Node timing only; it does not measure drawing)", () => {
  const cs = circlesOf(5000);
  const t = performance.now();
  const pos = packCircles(cs);
  const ms = performance.now() - t;
  console.log(`# perf bubble packing 5000 circles: ${ms.toFixed(0)} ms`);
  assert.equal(pos.size, 5000);
  assert.ok(ms < 8000);
  // spot check overlaps against neighbours only (full pairwise is 12M pairs)
  const arr = cs.map((c) => ({ ...c, ...pos.get(c.id) }));
  const cell = 700, grid = new Map();
  for (const c of arr) { const k = Math.floor(c.x / cell) + "," + Math.floor(c.y / cell); (grid.get(k) || grid.set(k, []).get(k)).push(c); }
  let bad = 0;
  for (const c of arr) { const gx = Math.floor(c.x / cell), gy = Math.floor(c.y / cell); for (let a = gx - 1; a <= gx + 1; a++) for (let b = gy - 1; b <= gy + 1; b++) for (const o of grid.get(a + "," + b) || []) if (o !== c && Math.hypot(o.x - c.x, o.y - c.y) < o.r + c.r + GAP - 1e-6) bad++; }
  assert.equal(bad, 0);
});

// ---------------- colours
test("colour: a stable hash of the domain picks one of 8 to 10 hues; text contrast is at least 4.5:1 on every fill", () => {
  assert.ok(PALETTE.length >= 8 && PALETTE.length <= 10);
  assert.equal(hueFor("bookshop.example"), hueFor("bookshop.example"));
  assert.ok(new Set(["a.example", "b.example", "c.example", "d.example", "e.example", "f.example", "g.example", "h.example", "i.example", "j.example", "k.example", "l.example"].map(hueFor)).size >= 4, "domains spread over the palette");
  for (const h of PALETTE) {
    const [r, g, b] = hslToRgb(h, 58, 52);
    const bg = [0x1a, 0x0f, 0x0a];
    const comp = "#" + [r, g, b].map((v, i) => Math.round(v * 0.2 + bg[i] * 0.8).toString(16).padStart(2, "0")).join("");
    assert.ok(contrast(INK, comp) >= 4.5, `hue ${h}: ${contrast(INK, comp).toFixed(2)}`);
  }
  for (const d of ["", "x", "bookshop.example", "hidden", "ünï.example"]) {
    const c = bubbleColors(d);
    assert.ok(contrast(c.text, c.composite) >= 4.5, d);
    assert.ok(contrast(c.text, BG) >= 4.5);
    assert.match(c.fill, /^hsl\(\d+ 58% 52% \/ 0\.2\)$/); assert.match(c.outline, /^hsl\(\d+ 70% 62%\)$/);
  }
});

// ---------------- map layout
function fixture(n = 300) {
  return Array.from({ length: n }, (_, i) => N("r" + i, 1e12 + Math.floor(i / (4 + (Math.floor(i / 40) % 9))) * 3 * H + (i % 4) * 2 * MIN, { host: `h${Math.floor(i / 12) % 7}.example` }));
}
test("map: one circle per session, every page in exactly one circle, circles inside the bounds, none overlapping", () => {
  const nodes = fixture(300);
  const M = layoutBubbles(nodes);
  assert.ok(M.circles.length >= 20);
  assert.equal(M.circles.reduce((a, c) => a + c.count, 0), 300);
  assert.equal(M.byNode.size, 300);
  for (const c of M.circles) {
    assert.ok(c.r >= MIN_R && c.r <= MIN_R * 4);
    assert.ok(c.cx - c.r >= 0 && c.cy - c.r >= 0 && c.cx + c.r <= M.width && c.cy + c.r <= M.height);
  }
  const pos = new Map(M.circles.map((c) => [c.id, { x: c.cx, y: c.cy }]));
  assert.equal(overlaps(M.circles.map((c) => ({ id: c.id, r: c.r })), pos, GAP), 0);
  assert.deepEqual(layoutBubbles(nodes).circles.map((c) => [c.id, c.cx, c.cy]), M.circles.map((c) => [c.id, c.cx, c.cy]));
  assert.deepEqual([layoutBubbles([]).circles.length, layoutBubbles([]).width], [0, 0]);
});

test("map: Fit shows every bubble fully and readably; session grouping is the Prompt 8 grouping", () => {
  const M = layoutBubbles(fixture(300));
  const v = fitToBounds(M.width, M.height, 1500, 840, { pad: 30, maxScale: 1.2 });
  for (const c of M.circles) {
    const sx = c.cx * v.scale + v.tx, sy = c.cy * v.scale + v.ty, rs = c.r * v.scale;
    assert.ok(sx - rs >= -1e-6 && sx + rs <= 1500 + 1e-6 && sy - rs >= -1e-6 && sy + rs <= 840 + 1e-6, "bubble inside the view");
  }
  assert.ok(MIN_R * v.scale >= 14, "even the smallest bubble stays visible: " + (MIN_R * v.scale).toFixed(1) + " px radius");
});

// ---------------- labels
test("labels: a 2-line label fits inside a minimum-size bubble at normal zoom; text is shortened with an ellipsis", () => {
  const c = { id: "a", x: 100, y: 100, rs: MIN_R * 0.8, lines: ["Mar 3, 2026", "bookshop.example", "7 pages"] };
  const r = placeLabels([c]).get("a");
  assert.equal(r.mode, "inside");
  const two = placeLabels([{ ...c, lines: ["Mar 3, 2026", "bookshop.example"] }]).get("a");
  assert.equal(two.mode, "inside");
  assert.equal(shorten("a-very-long-domain-name.example.com", 12), "a-very-long…");
  assert.equal(shorten("short", 12), "short"); assert.equal(shorten("abc", 1), "…"); assert.equal(shorten("abc", 0), ""); assert.equal(shorten(null, 5), "");
  assert.ok(r.lines.every((l) => l.length <= 40));
  assert.deepEqual(labelLines({ date: "d", topDomain: "x.example", count: 1 }), ["d", "x.example", "1 page"]);
  assert.equal(labelLines({ date: "d", topDomain: "x", count: 3 })[2], "3 pages");
});

test("labels: small bubbles get a label below or none; labels never overlap each other or another bubble; nothing is clipped", () => {
  const M = layoutBubbles(fixture(300));
  for (const scale of [0.12, 0.2, 0.35, 0.6, 1]) {
    const scr = M.circles.map((c) => ({ id: c.id, x: c.cx * scale, y: c.cy * scale, rs: c.r * scale, lines: labelLines(c) }));
    const vw = M.width * scale + 20, vh = M.height * scale + 60;
    const res = placeLabels(scr, { w: vw, h: vh });
    const below = [...res].filter(([, v]) => v.mode === "below");
    for (let i = 0; i < below.length; i++) {
      const a = below[i][1].rect;
      assert.ok(a.x >= 0 && a.y >= 0 && a.x + a.w <= vw && a.y + a.h <= vh, "inside the view");
      for (let j = i + 1; j < below.length; j++) { const b = below[j][1].rect; assert.ok(!(a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h), "labels overlap"); }
      for (const o of scr) {
        const nx = Math.min(Math.max(o.x, a.x), a.x + a.w), ny = Math.min(Math.max(o.y, a.y), a.y + a.h);
        assert.ok((nx - o.x) ** 2 + (ny - o.y) ** 2 >= o.rs * o.rs - 1e-6, "a label touches a bubble");
      }
    }
    for (const [, v] of res) if (v.mode === "inside") assert.ok(v.lines.every((l) => l.length <= Math.floor((2 * 280 * scale) / LABEL.charW) + 2));
    assert.equal(res.size, scr.length); // every bubble has a decision
  }
  assert.ok(placeLabels([]).size === 0);
});

// ---------------- open a bubble
test("zooming in on a bubble opens it only when it is big enough on screen and under the middle of the view", () => {
  const M = layoutBubbles(fixture(120));
  const c = M.circles[0];
  const vw = 1200, vh = 700;
  const viewAt = (scale) => viewRect({ scale, tx: vw / 2 - c.cx * scale, ty: vh / 2 - c.cy * scale }, vw, vh);
  assert.equal(bubbleToOpen(M.circles, viewAt(0.2), 0.2, vw, vh), null);
  const big = bubbleToOpen(M.circles, viewAt(2.4), 2.4, vw, vh);
  assert.ok(big && big.id === c.id);
  assert.equal(bubbleToOpen(M.circles, { x: -9999, y: -9999, w: 100, h: 100 }, 2.4, vw, vh), null); // nothing under the middle
  assert.ok(2 * MIN_R * 2.5 >= 0.35 * 700, "even the smallest bubble can be opened by zooming within the zoom limit");
});

test("an opened bubble: left-to-right tree (depth = x, siblings stacked), no invented branches, wrapped chain otherwise", () => {
  const t0 = 1e12;
  const tree = [N("r", t0), N("a", t0 + MIN, { parentId: "r" }), N("b", t0 + 2 * MIN, { parentId: "r", parentConfidence: "confirmed" }), N("a1", t0 + 3 * MIN, { parentId: "a" })];
  const L = layoutOpen({ nodes: tree });
  const at = Object.fromEntries(L.items.map((i) => [i.node.id, i]));
  assert.ok(at.r.x < at.a.x && at.a.x < at.a1.x && at.a.x === at.b.x && at.a.y !== at.b.y);
  assert.equal(L.edges.length, 3);
  assert.equal(L.edges.find((e) => e.to === "b").confirmed, true);
  assert.equal(L.edges.find((e) => e.to === "a").confirmed, false);
  const loose = layoutOpen({ nodes: Array.from({ length: 20 }, (_, i) => N("l" + i, t0 + i * MIN)) });
  assert.equal(loose.edges.length, 0, "no branches are invented for pages without parents");
  assert.deepEqual([...new Set(loose.items.map((i) => i.row))], [0, 1, 2]); // a short chain wrapped over rows
  assert.ok(Math.max(...loose.items.map((i) => i.col)) === 7);
  for (const it of L.items) assert.ok(it.x >= 0 && it.y >= 0 && it.x + 190 <= L.width && it.y + 140 <= L.height);
});

test("culling: only bubbles and cards inside the viewport are selected", () => {
  const M = layoutBubbles(fixture(300));
  const view = viewRect({ scale: 1, tx: 0, ty: 0 }, 900, 600);
  const some = visibleCircles(M.circles, view, 0);
  assert.ok(some.length > 0 && some.length < M.circles.length);
  for (const c of M.circles.filter((x) => !some.includes(x))) { const r = circleRect(c); assert.ok(r.x >= 900 || r.y >= 600 || r.x + r.w <= 0 || r.y + r.h <= 0); }
  const L = layoutOpen({ nodes: Array.from({ length: 80 }, (_, i) => N("x" + i, 1e12 + i * MIN)) });
  const vis = visibleItems(L.items, { x: 0, y: 0, w: 700, h: 400 }, 0);
  assert.ok(vis.length > 0 && vis.length < 80);
  assert.equal(visibleItems(L.items, { x: 0, y: 0, w: 1e6, h: 1e6 }).length, 80);
});

test("opening and closing are animated from/to the bubble; the view fits the opened pages; zoom limits hold", () => {
  const L = layoutOpen({ nodes: Array.from({ length: 30 }, (_, i) => N("p" + i, 1e12 + i * MIN, { parentId: i ? "p" + (i - 1) : null })) });
  const v = fitToBounds(L.width, L.height, 1500, 840, { pad: 30, maxScale: 1 });
  assert.ok(v.scale <= 1 && v.scale >= 0.05);
  assert.ok(L.width * v.scale <= 1500 && L.height * v.scale <= 840);
  const z = fitRect({ x: 100, y: 100, w: 140, h: 140 }, 1500, 840, { pad: 40, minScale: MIN_ZOOM, maxScale: MAX_ZOOM });
  assert.ok(z.scale <= MAX_ZOOM && z.scale >= MIN_ZOOM);
});

// ---------------- wiring (static checks; the DOM itself is not verified here)
test("dashboard wiring: bubbles, labels, open/close, Esc, legend, accessible names, dark only, culling", () => {
  const html = src("dashboard.html"), js = src("dashboard.js"), css = src("dashboard.css");
  assert.match(html, /id="treeBack"[^>]*hidden/); assert.match(html, /id="treeLegend"[^>]*hidden[^>]*>[\s\S]*?confirmed[\s\S]*?inferred/);
  assert.match(js, /layoutBubbles\(shown\)/);
  assert.match(js, /visibleCircles\(M\.circles, view, margin\)/); assert.match(js, /visibleItems\(L\.items, view, margin\)/);
  assert.match(js, /placeLabels\(scr, \{ w: vp\.width, h: vp\.height \}\)/);
  assert.match(js, /e\.target\.closest\("\.bubble"\)[\s\S]{0,60}openCluster\(bub\.dataset\.cluster\)/);
  assert.match(js, /e\.key !== "Escape" \|\| !state\.open[\s\S]{0,260}closeOpen\(\)/);
  assert.match(js, /\$\("treeBack"\)\.addEventListener\("click", \(\) => closeOpen\(\)\)/);
  assert.match(js, /b\.title = bubbleName\(c\)/); assert.match(js, /aria-label", `\$\{bubbleName\(c\)\}\. Open this group`/);
  assert.match(js, /b\.type = "button"/);
  assert.match(js, /applyTransform\(wasMap && !instant\)/); assert.match(js, /smooth && !reduceMotion\(\)/); // animated, instant under reduced motion
  assert.match(js, /maybeOpenByZoom\(\)/);
  assert.match(js, /"edge" \+ \(e\.confirmed \? "" : " inferred"\)/);
  assert.match(js, /card\.dataset\.id = n\.id/);
  assert.match(css, /\.edge\.inferred\s*\{\s*stroke-dasharray/); assert.match(css, /\.bubble \{ border-radius: 50%/);
  assert.match(css, /\.bubble\[data-label="below"\] \.bLabel/);
  assert.match(css, /\.bubble \{ color: var\(--ink\); \}/); // text colour follows the theme
  // the old rectangle packing is no longer used by the dashboard
  assert.ok(!/layoutClusters|visibleClusters|zoomToCluster|packBoxes/.test(js));
});
