import test from "node:test";
import assert from "node:assert/strict";
import { mobiusPoint, centerline, ribbonDir, SCALE_X, LIFT, sparkles, stars, TAU, clampTravel, tOfTravel, travelOfIndex, nodeT, nearestIndex, stepTravel, makeCamera, depthFade, buildQuads, sortBackToFront, stripNodes, T_MARGIN } from "../lib/mobius.js";

const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) < e, `${a} !~ ${b}`);

const P = (t, s = 0) => mobiusPoint(t, s);
const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const cross = (a, b) => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const len = (a) => Math.sqrt(dot(a, a));

test("centreline is a closed figure-eight", () => {
  for (const t of [0, 0.7, 2, 4.5]) {
    const a = centerline(t + TAU), b = centerline(t);
    near(a.x, b.x); near(a.y, b.y); near(a.z, b.z);
  }
  // it crosses itself in the plane (twice) but the arms are separated in z
  const c1 = centerline(Math.PI / 2), c2 = centerline(3 * Math.PI / 2);
  near(c1.x, 0); near(c1.y, 0); near(c2.x, 0); near(c2.y, 0);
  assert.ok(Math.abs(c1.z - c2.z) >= LIFT);
  // two lobes: widest at t=0 and t=pi
  near(centerline(0).x, SCALE_X); near(centerline(Math.PI).x, -SCALE_X);
});

test("ribbon orientation flips after one full loop (half twist)", () => {
  for (const t of [0, 0.5, 1.9, 3.3, 5.2]) {
    const a = ribbonDir(t), b = ribbonDir(t + TAU);
    near(len(a), 1);
    near(a.x, -b.x); near(a.y, -b.y); near(a.z, -b.z);
    const p = mobiusPoint(t + TAU, 0.3), q = mobiusPoint(t, -0.3);
    near(p.x, q.x); near(p.y, q.y); near(p.z, q.z);
  }
  // not a plain band: direction at t=0 and t=2*pi are opposite, so s=+w meets s=-w
  const d0 = ribbonDir(0), d1 = ribbonDir(TAU);
  assert.ok(dot(d0, d1) < -0.99);
});

test("clampTravel and stepTravel", () => {
  assert.equal(clampTravel(-3), 0); assert.equal(clampTravel(7), 1); assert.equal(clampTravel(NaN), 0); assert.equal(clampTravel(0.4), 0.4);
  near(stepTravel(0.5, 1, 11), 0.6); assert.equal(stepTravel(0.95, 5, 11), 1); assert.equal(stepTravel(0.05, -5, 11), 0);
  assert.equal(stepTravel(0.3, 1, 1), 0.3);
});

test("node mapping: older -> newer along t, inside the margin", () => {
  const n = 10;
  const ts = Array.from({ length: n }, (_, i) => nodeT(i, n));
  for (let i = 1; i < n; i++) assert.ok(ts[i] > ts[i - 1]);
  near(ts[0], T_MARGIN); near(ts[n - 1], TAU - T_MARGIN);
  assert.equal(travelOfIndex(0, 1), 0.5);
  near(tOfTravel(0.5), Math.PI);
  assert.equal(nearestIndex(travelOfIndex(4, n), n), 4);
  assert.equal(nearestIndex(9, n), n - 1); assert.equal(nearestIndex(0.3, 0), -1);
});

test("camera: focus point lands at screen centre; nearer points are bigger", () => {
  const cam = makeCamera({ focusT: 2, width: 800, height: 500 });
  const f = cam.project(P(2));
  near(f.x, 400, 1e-6); near(f.y, 250, 1e-6);
  const pts = Array.from({ length: 90 }, (_, i) => cam.project(P((i / 90) * TAU)));
  const near1 = pts.reduce((a, b) => (b.z > a.z ? b : a)), far1 = pts.reduce((a, b) => (b.z < a.z ? b : a));
  assert.ok(near1.scale > far1.scale);
  assert.ok(depthFade(near1.z) > depthFade(far1.z));
  assert.ok(depthFade(-99) >= 0.25 && depthFade(99) <= 1);
  const half = makeCamera({ focusT: 2, width: 800, height: 500, pan: 0.5 }).project(P(2));
  assert.ok(Math.abs(half.x - 400) > 1 || Math.abs(half.y - 250) > 1);
});

test("quads: 360 segments, no degenerate or inverted quads, winding is continuous", () => {
  const SEG = 360, w = 0.28;
  const cam = makeCamera({ focusT: 1.2 });
  const quads = buildQuads(SEG, 1, w, cam);
  assert.equal(quads.length, SEG);
  const normals = [];
  for (let i = 0; i < SEG; i++) {
    const a0 = mobiusPoint((i / SEG) * TAU, -w), a1 = mobiusPoint(((i + 1) / SEG) * TAU, -w), b0 = mobiusPoint((i / SEG) * TAU, w);
    const n = cross(sub(a1, a0), sub(b0, a0));
    assert.ok(len(n) > 1e-4, `quad ${i} is degenerate in 3D`); // real area, nowhere zero
    normals.push(n);
  }
  // consecutive normals agree (no inverted quad); only the closing seam may flip
  for (let i = 1; i < SEG; i++) assert.ok(dot(normals[i], normals[i - 1]) > 0, `winding flips at quad ${i}`);
  assert.ok(dot(normals[0], normals[SEG - 1]) < 0, "the seam is where the half twist shows up");
  // projected: facing is consistent with screen area sign; near-zero area only where it flips (edge-on)
  const maxA = Math.max(...quads.map((q) => Math.abs(q.area)));
  for (const q of quads) assert.equal(q.front, q.area < 0);
  for (let i = 1; i < SEG; i++) {
    if (quads[i].front !== quads[i - 1].front) assert.ok(Math.min(Math.abs(quads[i].area), Math.abs(quads[i - 1].area)) < maxA * 0.35, `front/back flips away from an edge-on quad at ${i}`);
  }
  assert.ok(quads.some((q) => q.front) && quads.some((q) => !q.front));
});

test("soft facing is continuous everywhere, including across the seam", () => {
  const SEG = 360;
  for (const [focusT, yaw, pitch] of [[1.2, 0, -0.55], [4, 0.6, -0.9], [2.5, -0.9, -0.2]]) {
    const q = buildQuads(SEG, 1, 0.28, makeCamera({ focusT, yaw, pitch }));
    for (const x of q) assert.ok(x.facing >= 0 && x.facing <= 1);
    for (let i = 0; i < SEG; i++) {
      const j = (i + 1) % SEG; // includes the wrap SEG-1 -> 0
      assert.ok(Math.abs(q[i].facing - q[j].facing) < 0.12, `facing jumps at ${i}->${j}`);
    }
    assert.ok(q.some((x) => x.facing > 0.85) && q.some((x) => x.facing < 0.15));
  }
});

test("sort: back-to-front by quad centre, stable", () => {
  const quads = buildQuads(360, 1, 0.28, makeCamera({ focusT: 3 }));
  const sorted = sortBackToFront(quads);
  assert.equal(sorted.length, 360);
  for (let i = 1; i < sorted.length; i++) assert.ok(sorted[i].depth >= sorted[i - 1].depth);
  assert.deepEqual(sortBackToFront(quads).map((q) => q.i), sorted.map((q) => q.i)); // repeatable
  const tie = sortBackToFront([{ depth: 1, k: "a" }, { depth: 0, k: "b" }, { depth: 1, k: "c" }, { depth: 1, k: "d" }]);
  assert.deepEqual(tie.map((x) => x.k), ["b", "a", "c", "d"]);
});

test("sparkles and stars are deterministic and in range", () => {
  assert.deepEqual(sparkles(10, 3), sparkles(10, 3));
  assert.notDeepEqual(sparkles(10, 3), sparkles(10, 4));
  for (const s of sparkles(50)) { assert.ok(s.t >= 0 && s.t < TAU && Math.abs(s.u) < 1); }
  for (const s of stars(50)) { assert.ok(s.x >= 0 && s.x < 1 && s.y >= 0 && s.y < 1 && s.r > 0); }
});

test("stripNodes caps at the 60 newest, oldest first", () => {
  const nodes = Array.from({ length: 100 }, (_, i) => ({ id: "n" + i, time: i }));
  const out = stripNodes(nodes.reverse());
  assert.equal(out.length, 60); assert.equal(out[0].time, 40); assert.equal(out[59].time, 99);
  assert.equal(stripNodes([]).length, 0);
});

import { pickCards, classifyNodes, cardSide, cardWeight, cardSlotT, sideOffset, makeParticles, stepParticles, makeSlowDetector, CARD_COUNT } from "../lib/mobius.js";

test("pickCards: nearest 12 to the focus, sorted, edges handled", () => {
  assert.deepEqual(pickCards(0, 0), []);
  assert.deepEqual(pickCards(5, 2), [0, 1, 2, 3, 4]);
  const mid = pickCards(60, 30);
  assert.equal(mid.length, CARD_COUNT);
  assert.deepEqual(mid, [25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 24].sort((a, b) => a - b)); // tie at 5.5/6: lower index wins
  assert.deepEqual(pickCards(60, 0), Array.from({ length: 12 }, (_, i) => i));
  assert.deepEqual(pickCards(60, 59), Array.from({ length: 12 }, (_, i) => 48 + i));
  assert.deepEqual(pickCards(60, 999).length, 12);
  assert.deepEqual(pickCards(60, NaN), Array.from({ length: 12 }, (_, i) => i));
  const frac = pickCards(60, 30.4); // fractional focus still gives 12 distinct, contiguous nodes
  assert.equal(new Set(frac).size, 12); assert.equal(frac[11] - frac[0], 11);
});

test("classifyNodes: exactly 12 cards, rest dots; few nodes are all cards", () => {
  const c = classifyNodes(60, 10);
  assert.equal(c.filter((x) => x === "card").length, 12);
  assert.equal(c.filter((x) => x === "dot").length, 48);
  assert.equal(c[10], "card"); assert.equal(c[59], "dot");
  assert.ok(classifyNodes(7, 3).every((x) => x === "card"));
  assert.deepEqual(classifyNodes(0, 0), []);
});

test("cards alternate sides, keep their side while travelling, and are spread along the ribbon", () => {
  const picked = pickCards(60, 20);
  for (let k = 1; k < picked.length; k++) assert.notEqual(cardSide(picked[k]), cardSide(picked[k - 1]));
  assert.equal(cardSide(7), cardSide(7));
  assert.equal(picked.filter((i) => cardSide(i) < 0).length, 6);
  const t0 = cardSlotT(20, 20, 60), t1 = cardSlotT(21, 20, 60);
  near(t1 - t0, 0.3); // spread wider than the node spacing
  near(cardSlotT(20, 20, 60), nodeT(20, 60)); // focus card sits on its node
  assert.ok(cardWeight(0) === 1 && cardWeight(6.8) < 0.1 && cardWeight(-3) === 1);
  assert.ok(cardWeight(5.6) > cardWeight(6.3));
});

test("sideOffset is perpendicular, of the right length, opposite per side", () => {
  const a = sideOffset(3, 4, 1, 50), b = sideOffset(3, 4, -1, 50);
  near(Math.hypot(a.x, a.y), 50); near(a.x * 3 + a.y * 4, 0);
  near(a.x, -b.x); near(a.y, -b.y);
  assert.deepEqual(sideOffset(0, 0, 1, 10), { x: 0, y: 10 });
});

test("particles: deterministic, step wraps, dt capped, input untouched", () => {
  const p = makeParticles(80, 5);
  assert.equal(p.length, 80);
  assert.deepEqual(p, makeParticles(80, 5));
  const before = JSON.stringify(p);
  const q = stepParticles(p, 0.066);
  assert.equal(JSON.stringify(p), before);
  assert.equal(q.length, 80);
  near(q[0].t, (p[0].t + p[0].v * 0.066) % TAU, 1e-12);
  const wrap = stepParticles([{ t: TAU - 0.001, u: 0, v: 1, size: 1, a: 1 }], 0.1)[0];
  assert.ok(wrap.t >= 0 && wrap.t < TAU && wrap.t < 0.2);
  near(stepParticles(p, 99)[3].t, stepParticles(p, 0.25)[3].t); // capped
  assert.equal(stepParticles(p, NaN)[1].t, p[1].t);
});

test("slow-frame detector trips after 30 consecutive slow frames only", () => {
  const d = makeSlowDetector(30, 30);
  for (let i = 0; i < 29; i++) assert.equal(d.push(45), false);
  assert.equal(d.push(10), false); // a fast frame resets the run
  assert.equal(d.run(), 0);
  let tripped = false;
  for (let i = 0; i < 30; i++) tripped = d.push(31);
  assert.equal(tripped, true);
  assert.equal(makeSlowDetector().push(30), false); // exactly 30 ms is not "above"
});
