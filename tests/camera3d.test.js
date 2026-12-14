import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { orbitFor, manualOrbit, bobFor, shadowFor, bezierPoint, trailPhase, trailPoints, scalePointer, ORBIT_YAW, ORBIT_PITCH, MAX_ORBIT_YAW, MAX_ORBIT_PITCH, TOUCH_GAIN } from "../lib/camera3d.js";
import { bubbleColors, PALETTE, hslToRgb, contrast } from "../lib/bubbles.js";

const src = (f) => readFileSync(new URL("../" + f, import.meta.url), "utf8");
const close = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) < e, `${a} vs ${b}`);

test("orbit: the camera swings round as you travel, smoothly, bounded, and rests at both ends and the middle", () => {
  for (const p of [0, 0.5, 1]) close(orbitFor(p).yaw, 0);
  assert.ok(orbitFor(0.25).yaw > 0.1 && orbitFor(0.75).yaw < -0.1, "it swings to both sides");
  let prev = orbitFor(0), worst = 0;
  for (let i = 1; i <= 1000; i++) { const o = orbitFor(i / 1000); worst = Math.max(worst, Math.abs(o.yaw - prev.yaw), Math.abs(o.pitch - prev.pitch)); prev = o; }
  assert.ok(worst < 0.005, "no jumps: " + worst);
  for (let i = 0; i <= 100; i++) { const o = orbitFor(i / 100); assert.ok(Math.abs(o.yaw) <= ORBIT_YAW + 1e-12 && Math.abs(o.pitch) <= ORBIT_PITCH + 1e-12); }
  assert.deepEqual(orbitFor(NaN), orbitFor(0.5)); assert.deepEqual(orbitFor(-3), orbitFor(0)); assert.deepEqual(orbitFor(9), orbitFor(1));
});

test("manual orbit (Alt + drag): proportional, bounded, safe with bad numbers", () => {
  assert.deepEqual(manualOrbit(0, 0), { yaw: 0, pitch: 0 });
  assert.ok(manualOrbit(100, 0).yaw > 0 && manualOrbit(-100, 0).yaw < 0 && manualOrbit(0, 100).pitch > 0);
  assert.equal(manualOrbit(1e6, 1e6).yaw, MAX_ORBIT_YAW); assert.equal(manualOrbit(-1e6, -1e6).pitch, -MAX_ORBIT_PITCH);
  assert.deepEqual(manualOrbit(NaN, undefined), { yaw: 0, pitch: 0 });
});

test("node depth: the bob is small, differs per node, is calmer for far nodes; the shadow sits below and scales with the node", () => {
  const b = (i, f) => bobFor(1.3, i, f, 2.4);
  assert.ok(Math.abs(b(0, 1)) <= 2.4 && Math.abs(b(5, 0)) <= 2.4 * 0.35 + 1e-9);
  assert.notEqual(b(0, 1), b(1, 1));
  assert.ok(Math.abs(bobFor(0.4, 3, 1, 2.4)) >= Math.abs(bobFor(0.4, 3, 0, 2.4)));
  assert.ok(Number.isFinite(bobFor(NaN, undefined, NaN)));
  const s = shadowFor(4, 1);
  assert.ok(s.dy > 4 && s.rx > s.ry && s.alpha > shadowFor(4, 0).alpha && s.alpha <= 0.3);
  assert.deepEqual(Object.values(shadowFor(NaN, NaN)).every(Number.isFinite), true);
});

test("light trails: the point lies on the curve, starts and ends on the nodes, the light cycles and each link differs", () => {
  const a = { x: 0, y: 0 }, c = { x: 50, y: -40 }, bb = { x: 100, y: 0 };
  assert.deepEqual(bezierPoint(a, c, bb, 0), a); assert.deepEqual(bezierPoint(a, c, bb, 1), bb);
  const mid = bezierPoint(a, c, bb, 0.5); close(mid.x, 50); close(mid.y, -20);
  assert.deepEqual(bezierPoint(a, c, bb, 7), bb); assert.deepEqual(bezierPoint(a, c, bb, NaN), a);
  for (let i = 0; i < 200; i++) { const p = trailPhase(i * 0.37, i); assert.ok(p >= 0 && p < 1); }
  assert.notEqual(trailPhase(2, 1), trailPhase(2, 2));
  close(trailPhase(1 / 0.45, 0), trailPhase(0, 0), 1e-9);               // one full cycle
  assert.ok(trailPhase(1.0, 3) !== trailPhase(1.2, 3));                  // it moves
  const pts = trailPoints(0.5, 5);
  assert.equal(pts.length, 5); assert.equal(pts[0].t, 0.5); assert.ok(pts[4].t < pts[0].t && pts[4].a < pts[0].a && pts.every((p) => p.a > 0 && p.r > 0));
  assert.ok(trailPoints(0.01, 5).every((p) => p.t >= 0));
});

test("touch parallax: a touch leans the view less than a mouse, and zero stays zero", () => {
  assert.ok(TOUCH_GAIN > 0 && TOUCH_GAIN < 1);
  assert.deepEqual(scalePointer({ x: 1, y: -1 }, TOUCH_GAIN), { x: TOUCH_GAIN, y: -TOUCH_GAIN });
  assert.deepEqual(scalePointer({ x: 0, y: 0 }, 0.6), { x: 0, y: 0 });
  assert.deepEqual(scalePointer({ x: NaN, y: 2 }, 1), { x: 0, y: 2 });
});

test("wiring: the orbit follows the timeline, Alt+drag orbits, touch leans the view, nodes float, links carry light", () => {
  const strip = src("dashboard-strip.js");
  assert.match(strip, /orbitFor\(nodes\.length > 1 \? m\.pos \/ \(nodes\.length - 1\) : 0\.5\)/);
  assert.match(strip, /yawOff: yawOff \+ tilt\.yaw \+ orb\.yaw, pitchOff: pitchOff \+ tilt\.pitch \+ orb\.pitch/);
  assert.match(strip, /orbit: e\.altKey \|\| e\.shiftKey/); assert.match(strip, /if \(moved && drag\.orbit\) \{ const o = manualOrbit\(dx, dy\)/);
  assert.match(strip, /drag && moved && !drag\.orbit/);
  assert.match(strip, /e\.pointerType === "touch" \? TOUCH_GAIN : 1/);
  assert.match(strip, /const fl = effects && !lite && !reduce\(\)/); assert.match(strip, /bobFor\(tSec, c\.i, alpha/); assert.match(strip, /shadowFor\(r, alpha\)/);
  assert.match(strip, /effects && !lite && !reduce\(\) && hs >= 0\.6/); assert.match(strip, /trailPoints\(trailPhase\(tSec/);
  // the orbit, the floating and the trails all stop with Effects off, lite mode or reduced motion; hit areas stay where they were
  assert.match(strip, /dots\.push\(\{ id, x: c\.p\.x, y: c\.p\.y,/);
});

test("the flat Strip uses the same design language as the 3D ribbon: slim dark glass body, glowing cyan rim, rungs, cyan-framed cards", () => {
  const strip = src("dashboard-strip.js");
  assert.match(strip, /W_HALF = fit\.w \* 0\.78/);
  assert.match(strip, /mix\(8 \+ 6 \* f, 17 \+ 11 \* f\)/);                  // dark glass body
  assert.match(strip, /const rimHue = 188 - 40/);                              // cyan rim drifting to amber
  assert.match(strip, /q\.i % 14 === 0 && fr > 0\.2/);                         // rungs across the ribbon
  assert.match(strip, /"#7ff3ff" : "rgba\(255,180,90,0\.45\)"/);               // card frame: cyan for the focus, amber for the rest
  assert.match(strip, /rgba\(14,9,20,0\.9\)/);                                  // same card panel colour as the 3D cards
  const m3 = src("dashboard-mobius3d.js");
  assert.match(m3, /rgba\(14,9,20,0\.9\)/); assert.match(m3, /rgba\(127,243,255,0\.9\)/);
});
