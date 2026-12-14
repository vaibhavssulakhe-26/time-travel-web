import test from "node:test";
import assert from "node:assert/strict";
import { LAYOUTS, normalizeLayout, DEFAULT_LAYOUT, ribbonSample, ribbonPoint, layoutPositions, nodeU, uOfTravel, MARGIN_U, modeView } from "../lib/layout.js";
import { assignSlots, planSlots, clampLines, dateTickIndices, SLOT_ORDER } from "../lib/slots.js";
import { wheelAmount, wheelSteps, applyDrag, posToTravel } from "../lib/input.js";
import { scrubberModel, posToFrac, fracToIndex, xToFrac, fracToX } from "../lib/scrubber.js";
import { planDelete, countsText } from "../lib/delete.js";
import { buildQuads, makeCamera, nodeT, TAU } from "../lib/mobius.js";

const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) < e, `${a} !~ ${b}`);
const finite = (o) => Object.values(o).every(Number.isFinite);

// ---------- layout modes ----------
test("layout: modes list, normalising, default", () => {
  assert.deepEqual(LAYOUTS, ["line", "arc", "loop", "flow"]); // Flow added in v6
  assert.equal(normalizeLayout("arc"), "flow"); assert.equal(normalizeLayout("zig"), DEFAULT_LAYOUT); assert.equal(normalizeLayout(undefined), DEFAULT_LAYOUT);
});

test("layout positions: finite, ordered by time, correct ends, all modes", () => {
  for (const mode of LAYOUTS) {
    for (const count of [0, 1, 2, 5, 60]) {
      const pts = layoutPositions(mode, count);
      assert.equal(pts.length, count);
      for (const p of pts) { assert.ok(finite(p), `${mode} ${count}`); assert.ok(p.u >= MARGIN_U - 1e-12 && p.u <= 1 - MARGIN_U + 1e-12 || count === 1); }
      for (let i = 1; i < pts.length; i++) assert.ok(pts[i].u > pts[i - 1].u, `${mode}: u increases with time`);
    }
  }
  for (const mode of ["line", "arc"]) { // left = oldest, right = newest, strictly left to right
    const pts = layoutPositions(mode, 40);
    for (let i = 1; i < pts.length; i++) assert.ok(pts[i].x > pts[i - 1].x, `${mode}: x increases`);
    assert.ok(pts[0].x < -1 && pts[39].x > 1, `${mode}: spans both sides`);
  }
  assert.deepEqual(layoutPositions("line", 1).map((p) => p.u), [0.5]);
  // loop matches the existing figure-eight mapping exactly
  const loop = layoutPositions("loop", 9);
  loop.forEach((p, i) => near(p.u * TAU, nodeT(i, 9), 1e-9));
});

test("layout shapes: line is a horizontal band, arc is a bowl-shaped half ring, loop closes", () => {
  const line = layoutPositions("line", 30);
  assert.ok(Math.max(...line.map((p) => Math.abs(p.y))) < 1e-9);          // flat band
  assert.ok(Math.max(...line.map((p) => Math.abs(p.z))) <= 0.25);          // gentle wave in depth
  const arc = layoutPositions("arc", 30);
  const low = Math.min(...arc.map((p) => p.y)), ends = Math.max(arc[0].y, arc[29].y);
  assert.ok(ends > low + 0.8); // a bowl: the middle is the lowest point and both ends rise (like a smile)
  const mid = arc.reduce((a, p) => (p.y < a.y ? p : a));
  assert.ok(Math.abs(mid.x) < 0.2 && Math.abs(arc[0].y - arc[29].y) < 0.05); // lowest in the middle, symmetric ends
  const a = ribbonSample("loop", 0).c, b = ribbonSample("loop", 1).c;
  near(a.x, b.x); near(a.y, b.y); near(a.z, b.z);
  for (const mode of ["line", "loop"]) { // one half twist: direction turns by 180 degrees from end to end
    const d0 = ribbonSample(mode, 0).d, d1 = ribbonSample(mode, 1).d;
    assert.ok(d0.x * d1.x + d0.y * d1.y + d0.z * d1.z < -0.99, `${mode} half twist`);
  }
  for (const mode of LAYOUTS) { // every mode: unit direction everywhere, and the ribbon turns edge-on to the page midway
    for (let k = 0; k <= 20; k++) { const d = ribbonSample(mode, k / 20).d; near(Math.hypot(d.x, d.y, d.z), 1, 1e-9); }
    if (mode !== "loop") near(Math.abs(ribbonSample(mode, 0.5).d.z), 1, 1e-9);
  }
  assert.ok(finite(ribbonPoint("arc", NaN, 0.2)) && finite(modeView("line")));
});

test("buildQuads works for every layout (no NaN, consistent winding, open ribbons have no seam fade)", () => {
  for (const mode of LAYOUTS) {
    const closed = mode === "loop";
    const cam = makeCamera({ focusPoint: ribbonPoint(mode, 0.5), pitch: modeView(mode).pitch, pan: modeView(mode).pan });
    const q = buildQuads(240, 1, 0.28, cam, (u, s) => ribbonPoint(mode, u, s), closed);
    assert.equal(q.length, 240);
    for (const x of q) { assert.ok(Number.isFinite(x.depth) && Number.isFinite(x.area) && x.facing >= 0 && x.facing <= 1); }
    if (!closed) for (let i = 1; i < q.length; i++) assert.ok(Math.abs(q[i].facing - q[i - 1].facing) < 0.25, `${mode} facing continuous`);
  }
  const cam = makeCamera({ focusPoint: { x: 0, y: 0, z: 0 } }), f = cam.project({ x: 0, y: 0, z: 0 });
  near(f.x, 400, 1e-6); near(f.y, 250, 1e-6);
});

// ---------- slots (declutter) ----------
test("assignSlots: focus in the middle, two each side, ends leave slots empty", () => {
  assert.deepEqual(assignSlots(0, 0), []);
  assert.deepEqual(assignSlots(60, 30).map((s) => [s.slot, s.index]), [[-2, 28], [-1, 29], [0, 30], [1, 31], [2, 32]]);
  assert.deepEqual(assignSlots(60, 0).map((s) => s.index), [0, 1, 2]);
  assert.deepEqual(assignSlots(60, 59).map((s) => s.index), [57, 58, 59]);
  assert.deepEqual(assignSlots(1, 0), [{ slot: 0, index: 0 }]);
  assert.equal(assignSlots(60, 29.6)[2].index, 30); // fractional position rounds to nearest
  assert.ok(assignSlots(60, NaN).length >= 1);
  assert.ok(assignSlots(60, 30).length <= 5);
});

test("planSlots (curve): 5 slots, bounds never overlap, inside the canvas, scales 1 / .75 / .6, ribbon above the hint", () => {
  for (const [W, H] of [[1740, 700], [1000, 600], [700, 420], [420, 300], [320, 260]]) {
    const { slots, ribbon, hint } = planSlots(W, H);
    assert.equal(slots.length, 5);
    assert.deepEqual(slots.map((s) => s.slot), SLOT_ORDER);
    for (const s of slots) {
      const b = s.bounds;
      assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.w <= W + 1e-9 && b.y + b.h <= H - hint + 1e-9, `inside ${W}x${H}`);
      assert.ok(s.alpha >= 0.55 && Number.isFinite(s.angle) && Math.abs(s.angle) <= 0.05);
      assert.ok(s.x >= b.x - 1e-9 && s.x + s.w <= b.x + b.w + 1e-9); // the card is inside its bounds
    }
    for (let i = 1; i < slots.length; i++) assert.ok(slots[i].bounds.x >= slots[i - 1].bounds.x + slots[i - 1].bounds.w, `no overlap at ${W}x${H}`);
    assert.deepEqual(slots.map((s) => s.scale), [0.6, 0.75, 1, 0.75, 0.6]);
    assert.ok(slots[2].w > slots[1].w && slots[1].w > slots[0].w && slots[2].alpha >= slots[1].alpha);
    // gentle curve: the outer cards sit lower than the focus card, symmetric, and tilt with the curve
    assert.ok(slots[0].cy > slots[2].cy && slots[4].cy > slots[2].cy && Math.abs(slots[0].cy - slots[4].cy) < 1e-9);
    assert.ok(slots[0].angle < 0 && slots[4].angle > 0 && slots[2].angle === 0);
    assert.ok(ribbon.h > 0.6 * H && ribbon.h <= H, "the ribbon may fill most of the canvas");
  }
});

test("clampLines: wraps, clamps to 2 lines with an ellipsis, never exceeds the width", () => {
  const m = (s) => s.length * 7;
  assert.deepEqual(clampLines("Short title", 2, 200, m), ["Short title"]);
  const long = clampLines("A very long page title that certainly needs more than two lines of text to show", 2, 140, m);
  assert.equal(long.length, 2); assert.ok(long[1].endsWith("…")); assert.ok(long.every((l) => m(l) <= 140));
  const word = clampLines("Supercalifragilisticexpialidocious_and_more_and_more", 2, 100, m);
  assert.ok(word.length <= 2 && word.every((l) => m(l) <= 100));
  assert.deepEqual(clampLines("", 2, 100, m), [""]);
  assert.equal(clampLines("one two three four", 1, 80, m).length, 1);
});

test("dateTickIndices: only where the day changes, at most `max`, repeated days dropped", () => {
  const at = (d, h) => new Date(2026, 0, d, h).getTime();
  const times = [at(1, 9), at(1, 10), at(1, 11), at(2, 8), at(2, 9), at(5, 1), at(5, 2)];
  assert.deepEqual(dateTickIndices(times), [0, 3, 5]);
  const many = Array.from({ length: 40 }, (_, i) => at(1 + i % 28, 1) + Math.floor(i / 28) * 30 * 86400000 + i * 86400000);
  const ticks = dateTickIndices(Array.from({ length: 40 }, (_, i) => new Date(2026, 0, 1 + i, 12).getTime()), { max: 6 });
  assert.ok(ticks.length <= 6 && ticks[0] === 0); void many;
  assert.deepEqual(dateTickIndices(times, { visible: (i) => i >= 3 }), [3, 5]);
  assert.deepEqual(dateTickIndices([]), []);
});

// ---------- input ----------
test("wheelAmount picks the dominant axis; shift+wheel (deltaX) and swipes work; line/page modes scale", () => {
  assert.equal(wheelAmount({ deltaX: 0, deltaY: 100 }), 100);
  assert.equal(wheelAmount({ deltaX: -80, deltaY: 5 }), -80);   // horizontal swipe
  assert.equal(wheelAmount({ deltaX: 120, deltaY: 0, shiftKey: true }), 120);
  assert.equal(wheelAmount({ deltaX: 3, deltaY: -40 }), -40);
  assert.equal(wheelAmount({ deltaX: 0, deltaY: 2, deltaMode: 1 }), 32);
  assert.equal(wheelAmount({ deltaX: 0, deltaY: 1, deltaMode: 2 }), 400);
  assert.equal(wheelAmount({}), 0);
  assert.equal(wheelAmount({ deltaX: "x", deltaY: undefined }), 0);
  near(wheelSteps(100), 1.5); assert.equal(wheelSteps(-3, true), -1); assert.equal(wheelSteps(0, true), 0);
});

test("applyDrag: line travels horizontally, arc/loop orbit, all clamped", () => {
  const start = { yaw: 0, pitch: -0.5, pos: 10 };
  const l = applyDrag("line", start, 52, 999, 60);
  near(l.pos, 8); assert.equal(l.yaw, 0); assert.equal(l.pitch, -0.5); // dragging right goes back in time
  assert.equal(applyDrag("line", start, -99999, 0, 60).pos, 59);
  assert.equal(applyDrag("line", start, 99999, 0, 60).pos, 0);
  assert.equal(applyDrag("line", start, 10, 0, 1).pos, 0);
  for (const mode of ["arc", "loop"]) {
    const o = applyDrag(mode, start, 100, 50, 60);
    assert.equal(o.pos, 10); near(o.yaw, 0.5); near(o.pitch, -0.3);
    assert.equal(applyDrag(mode, start, 99999, 99999, 60).yaw, 1.1);
    assert.equal(applyDrag(mode, start, -99999, -99999, 60).pitch, -1.1);
    assert.equal(applyDrag(mode, start, 0, 99999, 60).pitch, -0.15);
  }
  assert.equal(posToTravel(59, 60), 1); assert.equal(posToTravel(0, 60), 0); assert.equal(posToTravel(3, 1), 0.5);
});

// ---------- scrubber ----------
test("scrubber model: fractions proportional to time, markers, empty and single cases", () => {
  const D = 86400000, t0 = new Date(2026, 0, 1, 12).getTime();
  const times = [t0, t0 + 1 * D, t0 + 2 * D, t0 + 6 * D, t0 + 10 * D];
  const m = scrubberModel(times);
  assert.equal(m.n, 5); assert.equal(m.unit, "day");
  near(m.nodeFracs[0], 0); near(m.nodeFracs[4], 1); near(m.nodeFracs[3], 0.6);
  assert.ok(m.markers.length >= 9 && m.markers.every((k) => k.frac >= 0 && k.frac <= 1));
  for (let i = 1; i < m.markers.length; i++) assert.ok(m.markers[i].t > m.markers[i - 1].t);
  const long = scrubberModel([t0, t0 + 200 * D]);
  assert.equal(long.unit, "week"); assert.ok(long.markers.length <= 60 && long.markers.length > 10);
  assert.ok(long.markers.every((k) => new Date(k.t).getDay() === 1)); // Mondays
  assert.deepEqual(scrubberModel([]).markers, []);
  assert.deepEqual(scrubberModel([5]).nodeFracs, [0.5]);
  assert.deepEqual(scrubberModel([7, 7, 7]).nodeFracs, [0, 0.5, 1]); // same instant: spread by index
});

test("scrubber mapping: position <-> fraction <-> index, pixels", () => {
  const D = 86400000, t0 = 1e12;
  const m = scrubberModel([t0, t0 + D, t0 + 4 * D]);
  near(posToFrac(m, 0), 0); near(posToFrac(m, 1), 0.25); near(posToFrac(m, 2), 1); near(posToFrac(m, 0.5), 0.125);
  near(posToFrac(m, -5), 0); near(posToFrac(m, 99), 1); assert.equal(posToFrac(scrubberModel([]), 3), 0);
  assert.equal(fracToIndex(m, 0.0), 0); assert.equal(fracToIndex(m, 0.2), 1); assert.equal(fracToIndex(m, 0.9), 2); assert.equal(fracToIndex(m, 5), 2);
  assert.equal(fracToIndex(scrubberModel([]), 0.5), -1);
  near(xToFrac(8, 208), 0); near(xToFrac(104, 208), 0.5); near(xToFrac(9999, 208), 1); near(xToFrac(-5, 208), 0);
  near(fracToX(0.5, 208), 104); assert.equal(xToFrac(3, 10), 0);
});

// ---------- delete ----------
test("planDelete re-attaches children to the grandparent", () => {
  const N = (id, parentId = null) => ({ id, parentId });
  const nodes = [N("a"), N("b", "a"), N("c", "b"), N("d", "b"), N("e", "a")];
  const p = planDelete(nodes, "b");
  assert.equal(p.remove, "b");
  assert.deepEqual(p.patches, [{ id: "c", parentId: "a" }, { id: "d", parentId: "a" }]);
  assert.deepEqual(planDelete(nodes, "a").patches, [{ id: "b", parentId: null }, { id: "e", parentId: null }]); // root: children become roots
  assert.deepEqual(planDelete(nodes, "c"), { remove: "c", patches: [] });
  assert.deepEqual(planDelete(nodes, "zzz"), { remove: null, patches: [] });
  // missing parent, self parent and cycles are safe
  assert.deepEqual(planDelete([N("x", "gone"), N("y", "x")], "x").patches, [{ id: "y", parentId: null }]);
  assert.deepEqual(planDelete([N("s", "s"), N("t", "s")], "s").patches, [{ id: "t", parentId: null }]);
  const cyc = planDelete([N("p", "q"), N("q", "p"), N("k", "q")], "q");
  assert.deepEqual(cyc.patches.sort((a, b) => (a.id < b.id ? -1 : 1)), [{ id: "k", parentId: null }, { id: "p", parentId: null }]);
  assert.equal(planDelete(nodes, "b").patches.every((x) => x.parentId !== "b"), true);
});

test("countsText", () => {
  assert.equal(countsText({ nodes: 1, shots: 0, embeddings: 2 }), "1 page, 0 screenshots and 2 search vectors");
  assert.equal(countsText(), "0 pages, 0 screenshots and 0 search vectors");
});
