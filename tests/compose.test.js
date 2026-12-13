import test from "node:test";
import assert from "node:assert/strict";
import { endFade, taperScale, END_FADE, TAPER } from "../lib/ribbon.js";
import { composeOpen, isOpenMode, leaderSegment, ROW_GAP, ROW_GAP_MAX, LEADER_MAX, WIDTH_FRAC, OPEN_MODES } from "../lib/compose.js";
import { rowExtent, shiftPlan, markerBottom, planSlots } from "../lib/slots.js";
import { cameraFor, ribbonPoint, focusU, FIT_MARGIN, MAX_PAN, ribbonSample } from "../lib/layout.js";
import { buildFlow, flowGeometry, flowFit, focusWorld, geometryPoints, flowNoteVisible } from "../lib/flow.js";
import { generateSamples } from "../lib/sample.js";

const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) < e, `${a} !~ ${b}`);
const SIZES = [[1280, 720], [1600, 800], [1920, 900]];

// ---------- ends ----------
test("endFade: 0 at both ends, 1 inside, symmetric, monotone, within 0..1", () => {
  near(endFade(0), 0); near(endFade(1), 0); near(endFade(0.5), 1); near(endFade(END_FADE), 1); near(endFade(1 - END_FADE), 1);
  for (let t = 0; t <= 0.5; t += 0.005) { near(endFade(t), endFade(1 - t), 1e-12); assert.ok(endFade(t) >= 0 && endFade(t) <= 1); }
  let prev = -1; for (let t = 0; t <= END_FADE; t += 0.001) { const v = endFade(t); assert.ok(v >= prev - 1e-12); prev = v; }
  assert.ok(endFade(END_FADE / 2) > 0.3 && endFade(END_FADE / 2) < 0.7);
  assert.equal(endFade(-3), 0); assert.equal(endFade(7), 0); assert.equal(endFade(NaN) === endFade(NaN) || Number.isNaN(endFade(NaN)), true);
});

test("taperScale: full width until the last ~20%, then down to a point (exactly 0 at the end)", () => {
  near(taperScale(0), 1); near(taperScale(1 - TAPER), 1); assert.equal(taperScale(1), 0);
  let prev = 2;
  for (let t = 1 - TAPER; t <= 1; t += 0.002) { const v = taperScale(t); assert.ok(v <= prev + 1e-12 && v >= 0 && v <= 1); prev = v; }
  assert.ok(taperScale(1 - TAPER / 2) > 0.3 && taperScale(1 - TAPER / 2) < 0.7);
  assert.equal(taperScale(-1), 1); assert.equal(taperScale(5), 0);
});

// ---------- leader ----------
test("leaderSegment is never longer than the limit and points at the target", () => {
  const a = leaderSegment({ x: 0, y: 0 }, { x: 0, y: -40 });
  near(a.len, 40); near(a.natural, 40); near(a.y, -40);
  const b = leaderSegment({ x: 10, y: 10 }, { x: 10, y: -200 });
  near(b.len, LEADER_MAX); near(b.natural, 210); near(b.y, 10 - LEADER_MAX); near(b.x, 10);
  const c = leaderSegment({ x: 0, y: 0 }, { x: 300, y: 400 }); near(c.len, 60); near(c.x, 36); near(c.y, 48);
  assert.equal(leaderSegment({ x: 1, y: 1 }, { x: 1, y: 1 }).len, 0);
});

// ---------- row helpers ----------
test("shiftPlan moves the whole row down without changing sizes or overlaps; rowExtent includes the markers", () => {
  const p = planSlots(1600, 800), q = shiftPlan(p, 123);
  assert.equal(q.slots.length, 5);
  q.slots.forEach((s, i) => { near(s.cy - p.slots[i].cy, 123); near(s.bounds.y - p.slots[i].bounds.y, 123); near(s.w, p.slots[i].w); near(s.bounds.x, p.slots[i].bounds.x); });
  near(q.rowTop - p.rowTop, 123);
  const e = rowExtent(p);
  assert.ok(e.bottom > Math.max(...p.slots.map((s) => s.bounds.y + s.bounds.h)), "markers hang below the cards");
  assert.ok(markerBottom(p.slots[2]) > p.slots[2].cy + p.slots[2].h / 2);
});

// ---------- composition ----------
const chain = () => Array.from({ length: 30 }, (_, i) => ({ id: "n" + i, parentId: i ? "n" + (i - 1) : null, time: i, title: "t" + i }));
const withBranches = () => { const nodes = generateSamples(1.7e12); const flow = buildFlow(nodes), geom = flowGeometry(flow, nodes.length); return { nodes, flow, geom, fit: flowFit(geom) }; };

function cases() {
  const out = [];
  const wb = withBranches();
  const nb = (() => { const nodes = chain(); const flow = buildFlow(nodes); return { nodes, flow, geom: flowGeometry(flow, nodes.length) }; })();
  assert.ok(wb.flow.branches.length >= 3 && nb.flow.branches.length === 0);
  for (const [W, H] of SIZES) {
    for (const mode of ["line", "arc"]) out.push({ W, H, mode, label: `${mode} ${W}x${H}`, shape: null, geom: null, n: 40 });
    out.push({ W, H, mode: "flow", label: `flow (no branches) ${W}x${H}`, shape: null, geom: null, n: nb.nodes.length });
    out.push({ W, H, mode: "flow", label: `flow (branches) ${W}x${H}`, shape: { centre: wb.fit.centre, extents: wb.fit.ext, points: (w) => geometryPoints(wb.geom, w, 72) }, geom: wb.geom, n: wb.nodes.length });
  }
  return out;
}

test("composition: the shape and the card row form one block, centred in the ribbon area", () => {
  for (const c of cases()) {
    const r = composeOpen({ mode: c.mode, W: c.W, H: c.H, shape: c.shape });
    const mid = (r.shapeTop + r.rowBottom) / 2, band = (r.availTop + r.availBottom) / 2;
    assert.ok(Math.abs(mid - band) < 1.5, `${c.label}: block centre ${mid.toFixed(1)} vs band ${band.toFixed(1)}`);
    assert.ok(r.shapeTop >= r.availTop - 1e-6 && r.rowBottom <= r.availBottom + 1e-6, `${c.label}: block inside the usable band`);
  }
});

test("composition: the card row is 36-48 px below the lowest point of the shape over the cards (never touching branches that arc below)", () => {
  for (const c of cases()) {
    const r = composeOpen({ mode: c.mode, W: c.W, H: c.H, shape: c.shape });
    const gap = r.rowTop - r.lowest;
    assert.ok(gap >= ROW_GAP - 1e-6 && gap <= ROW_GAP_MAX + 1e-6, `${c.label}: gap ${gap.toFixed(1)}`);
    assert.equal(r.plan.rowTop, r.rowTop);
  }
  // every ribbon point above the cards stays above the row top minus the gap
  const wb = withBranches();
  for (const [W, H] of SIZES) {
    const r = composeOpen({ mode: "flow", W, H, shape: { centre: wb.fit.centre, extents: wb.fit.ext, points: (w) => geometryPoints(wb.geom, w, 72) } });
    const v = cameraFor({ mode: "flow", uf: 0.5, W, RH: H, focal: r.fit.focal, centre: wb.fit.centre, focusWorld: focusWorld(wb.geom, 20), cy: r.cy, lockY: true });
    for (const p of geometryPoints(wb.geom, r.fit.w, 90)) {
      const q = v.rest.project(p);
      if (q.x >= r.rowL && q.x <= r.rowR) assert.ok(q.y <= r.rowTop - ROW_GAP + 1e-6, `${W}x${H}: shape point at y=${q.y.toFixed(1)} reaches the cards (row top ${r.rowTop.toFixed(1)})`);
    }
  }
});

test("composition: leader line from the focus card to its dot is at most 60 px, cards never overlap and stay inside the canvas", () => {
  for (const c of cases()) {
    const r = composeOpen({ mode: c.mode, W: c.W, H: c.H, shape: c.shape });
    const { slots } = r.plan;
    assert.equal(slots.length, 5);
    for (const s of slots) {
      const b = s.bounds;
      assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.w <= c.W && markerBottom(s) <= c.H - r.plan.hint + 1e-6, `${c.label}: slot ${s.slot} inside the canvas`);
    }
    for (let i = 1; i < slots.length; i++) assert.ok(slots[i].bounds.x >= slots[i - 1].bounds.x + slots[i - 1].bounds.w, `${c.label}: no overlap`);
    // the focus node's dot: follow a few focus positions (the view only pans sideways)
    const nodes = c.geom ? c.geom.nodes : null;
    for (const pos of c.geom ? [0, 9, 20, 33, 39] : [0, 0.3, 0.5, 0.8, 1]) {
      const fw = c.geom ? focusWorld(c.geom, pos) : null;
      const uf = c.geom ? 0.5 : 0.03 + 0.94 * pos;
      const v = cameraFor({ mode: c.mode, uf, W: c.W, RH: c.H, focal: r.fit.focal, centre: c.shape ? c.shape.centre : null, focusWorld: fw, cy: r.cy, lockY: true });
      const dot = v.focus, focusSlot = slots[2];
      const seg = leaderSegment({ x: focusSlot.cx, y: focusSlot.cy - focusSlot.h / 2 }, dot);
      assert.ok(seg.len <= LEADER_MAX + 1e-9, `${c.label}: leader ${seg.len.toFixed(1)}`);
      assert.ok(Math.abs(v.pan.dy) === 0, "no vertical pan in the open layouts");
      assert.ok(Math.abs(v.pan.dx) <= MAX_PAN * c.W + 1e-9);
      // (In Flow with branches a branch can hang below the trunk, so the focus dot can be far above the cards there; the drawn leader is capped either way.
      //  Arc is a bowl: with the focus in the middle its dot is the lowest point, right above the card row)
      if ((c.mode === "line" || c.mode === "arc" || (c.mode === "flow" && !c.geom)) && Math.abs(dot.x - focusSlot.cx) < 0.02 * c.W) assert.ok(seg.natural < 140, `${c.label}: with the focus near the middle the dot is close to the card (${seg.natural.toFixed(0)} px)`);
    }
    void nodes;
  }
});

test("composition: the shape keeps the fit margin and stays inside the usable band; width follows the ribbon-area height", () => {
  for (const c of cases()) {
    const r = composeOpen({ mode: c.mode, W: c.W, H: c.H, shape: c.shape });
    const v = cameraFor({ mode: c.mode, uf: 0.5, W: c.W, RH: c.H, focal: r.fit.focal, centre: c.shape ? c.shape.centre : null, focusWorld: c.geom ? focusWorld(c.geom, 20) : null, cy: r.cy, lockY: true });
    const pts = c.shape ? c.shape.points(r.fit.w) : (() => { const o = []; for (let k = 0; k <= 72; k++) for (const sg of [-1, 1]) o.push(ribbonPoint(c.mode, k / 72, sg * r.fit.w, 1)); return o; })();
    for (const p of pts) {
      const q = v.rest.project(p);
      assert.ok(Number.isFinite(q.x) && Number.isFinite(q.y));
      assert.ok(q.x >= (FIT_MARGIN - 0.03) * c.W && q.x <= (1 - FIT_MARGIN + 0.03) * c.W, `${c.label}: x ${q.x.toFixed(0)}`);
      assert.ok(q.y >= r.availTop - 1.5 && q.y <= r.availBottom + 1.5, `${c.label}: y ${q.y.toFixed(0)}`);
    }
    const px = 2 * r.fit.w * (r.fit.focal / 4.2), want = (WIDTH_FRAC[c.mode] || 0.14) * r.regionH;
    assert.ok(Math.abs(px - want) / want < 0.12, `${c.label}: ribbon ${px.toFixed(0)} px vs ${want.toFixed(0)} px wanted`);
  }
  assert.ok(WIDTH_FRAC.arc < WIDTH_FRAC.line && WIDTH_FRAC.line === WIDTH_FRAC.flow && WIDTH_FRAC.line === 0.14 && WIDTH_FRAC.arc === 0.12);
});

test("composition is stable: same input, same answer; open layouts do not rotate with the focus", () => {
  const a = composeOpen({ mode: "line", W: 1600, H: 800 }), b = composeOpen({ mode: "line", W: 1600, H: 800 });
  assert.deepEqual(a, b);
  for (const mode of OPEN_MODES) assert.ok(isOpenMode(mode));
  assert.equal(isOpenMode("loop"), false);
  for (const mode of ["line", "arc", "flow"]) for (const uf of [0.05, 0.3, 0.6, 0.95]) {
    const v = cameraFor({ mode, uf, W: 1600, RH: 800, focal: 800, cy: 300, lockY: true }).cam;
    const w = cameraFor({ mode, uf: 0.5, W: 1600, RH: 800, focal: 800, cy: 300, lockY: true }).cam;
    // same projection of the same world point whatever the focus (only the sideways pan differs)
    const p = ribbonPoint(mode, 0.5, 0.2, 1), q = v.project(p), r = w.project(p);
    assert.ok(Math.abs(q.y - r.y) < 1e-9);
  }
  assert.ok(ribbonSample("arc", 0.4).c);
});

test("Flow empty-state note: only in Flow, only with pages, only while there are no branches", () => {
  assert.equal(flowNoteVisible({ mode: "flow", branchCount: 0, nodeCount: 12 }), true);
  assert.equal(flowNoteVisible({ mode: "flow", branchCount: 1, nodeCount: 12 }), false);
  assert.equal(flowNoteVisible({ mode: "flow", branchCount: 0, nodeCount: 0 }), false);
  for (const m of ["line", "arc", "loop"]) assert.equal(flowNoteVisible({ mode: m, branchCount: 0, nodeCount: 12 }), false);
});


test("Arc is a bowl: the focus in the middle sits at the lowest point of the shape, right above the card row, and the leader stays short", () => {
  for (const [W, H] of SIZES) {
    const r = composeOpen({ mode: "arc", W, H });
    const v = cameraFor({ mode: "arc", uf: 0.5, W, RH: H, focal: r.fit.focal, cy: r.cy, lockY: true });
    // the middle of the ribbon is the lowest part of the whole shape
    const centre = []; for (let k = 0; k <= 80; k++) centre.push(v.rest.project(ribbonPoint("arc", k / 80, 0, 1)));
    const lowestCentre = centre.reduce((a, p) => (p.y > a.y ? p : a));
    assert.ok(Math.abs(lowestCentre.x - W / 2) < 0.05 * W, `${W}x${H}: lowest point of the bowl is in the middle (x=${lowestCentre.x.toFixed(0)})`);
    assert.ok(centre[0].y < lowestCentre.y - 30 && centre[80].y < lowestCentre.y - 30, "both ends are higher");
    // the focus dot is that lowest point; the leader to the focus card is short and the dot is near the card
    const dot = v.focus, slot = r.plan.slots[2];
    assert.ok(Math.abs(dot.x - slot.cx) < 0.02 * W);
    const seg = leaderSegment({ x: slot.cx, y: slot.cy - slot.h / 2 }, dot);
    assert.ok(seg.len <= LEADER_MAX && seg.natural <= 110, `${W}x${H}: natural distance ${seg.natural.toFixed(0)} px`);
    // the ends rise, so nothing hangs lower than the middle: the row is the same gap below the lowest point
    assert.ok(Math.abs(r.rowTop - r.lowest - ROW_GAP) < 1e-6);
    // end tips stay inside the usable band
    for (const p of centre) assert.ok(p.y >= r.availTop - 1.5 && p.y <= r.availBottom);
  }
});
