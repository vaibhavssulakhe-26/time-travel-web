import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { normalizePointer, dampTo, tiltFor, parallax, MAX_YAW, MAX_PITCH } from "../lib/pointer.js";

const rect = { left: 100, top: 50, width: 800, height: 400 };
test("normalizePointer: centre is 0, edges are +-1, outside is clamped, bad input is the centre", () => {
  assert.deepEqual(normalizePointer(500, 250, rect), { x: 0, y: 0 });
  assert.deepEqual(normalizePointer(100, 50, rect), { x: -1, y: -1 });
  assert.deepEqual(normalizePointer(900, 450, rect), { x: 1, y: 1 });
  assert.deepEqual(normalizePointer(5000, -5000, rect), { x: 1, y: -1 });
  for (const bad of [[NaN, 1], [1, undefined]]) assert.deepEqual(normalizePointer(bad[0], bad[1], rect), { x: 0, y: 0 });
  assert.deepEqual(normalizePointer(1, 1, { left: 0, top: 0, width: 0, height: 10 }), { x: 0, y: 0 });
  assert.deepEqual(normalizePointer(1, 1, null), { x: 0, y: 0 });
});

test("dampTo: smooth approach, frame-rate independent, snaps exactly so a loop can stop, safe with bad numbers", () => {
  let v = 0; const seen = [];
  for (let i = 0; i < 300 && v !== 1; i++) { v = dampTo(v, 1, 1 / 60); seen.push(v); }
  assert.equal(v, 1);                                   // arrived exactly
  assert.ok(seen.every((x, i) => i === 0 || x >= seen[i - 1]) && seen[0] > 0 && seen[0] < 0.2); // monotonic, no jump
  const a = dampTo(0, 1, 1 / 30, 7), b = dampTo(dampTo(0, 1, 1 / 60, 7), 1, 1 / 60, 7);
  assert.ok(Math.abs(a - b) < 1e-9, "two 60 fps steps equal one 30 fps step");
  assert.equal(dampTo(0.5, 0.5, 0.016), 0.5);
  assert.equal(dampTo(NaN, 2, 0.016), 2); assert.equal(dampTo(1, NaN, 0.016), 1); assert.equal(dampTo(0, 1, NaN), 0);
  assert.ok(dampTo(0, 1, 10) <= 1 && dampTo(0, 1, 10) > 0.8); // a huge dt is capped (0.25 s), never overshoots
});

test("tiltFor and parallax: small, bounded, opposite signs where expected", () => {
  assert.deepEqual(tiltFor({ x: 0, y: 0 }), { yaw: 0, pitch: 0 });
  const t = tiltFor({ x: 1, y: -1 });
  assert.equal(t.yaw, MAX_YAW); assert.equal(t.pitch, -MAX_PITCH);
  assert.ok(MAX_YAW < 0.1 && MAX_PITCH < 0.1, "a subtle lean");
  assert.deepEqual(tiltFor({ x: 9, y: 9 }), { yaw: MAX_YAW, pitch: MAX_PITCH });
  const p = parallax({ x: 1, y: 1 }, 1, 12);
  assert.ok(p.x < 0 && p.y < 0 && Math.abs(p.x) === 12);
  assert.ok(Math.abs(parallax({ x: 1, y: 0 }, 2, 12).x) === 2 * Math.abs(parallax({ x: 1, y: 0 }, 1, 12).x)); // nearer layers move more
  assert.equal(Math.abs(parallax({ x: 0, y: 0 }).x), 0);
});

test("wiring: the Strip leans and shifts its backdrop only with Effects on and motion allowed; the cursor loop stops when idle", () => {
  const strip = readFileSync(new URL("../dashboard-strip.js", import.meta.url), "utf8");
  const cur = readFileSync(new URL("../dashboard-cursor.js", import.meta.url), "utf8");
  const css = readFileSync(new URL("../dashboard.css", import.meta.url), "utf8");
  const html = readFileSync(new URL("../dashboard.html", import.meta.url), "utf8");
  assert.match(strip, /if \(effects && !reduce\(\)\) \{ ptrTarget = scalePointer\(normalizePointer\(/);
  assert.match(strip, /const tilt = effects && !reduce\(\) \? tiltFor\(ptr\)/);
  assert.match(strip, /yawOff: yawOff \+ tilt\.yaw \+ orb\.yaw, pitchOff: pitchOff \+ tilt\.pitch \+ orb\.pitch/);
  assert.match(strip, /ptr\.x === ptrTarget\.x && ptr\.y === ptrTarget\.y/); // the frame loop can go idle again
  assert.match(strip, /pointerleave", \(\) => \{ ptrTarget = \{ x: 0, y: 0 \}/);
  assert.match(cur, /!document\.hidden && \(r\.x !== t\.x/); assert.match(cur, /if \(document\.hidden\) \{ off\(\)/);
  assert.match(cur, /mq\.matches \|\| coarse\.matches \|\| e\.pointerType === "touch"/);
  for (const id of ["cursorDot", "cursorRing", "cursorTrail"]) { assert.match(html, new RegExp(`id="${id}" aria-hidden="true"`)); assert.match(css, new RegExp(`#${id}[^{]*\\{[^}]*pointer-events: none`)); }
  assert.match(css, /#cursorRing, #cursorDot, #cursorTrail \{ display: none !important/);
});

import { pulseWeight, edgeThickness } from "../lib/ribbon.js";
test("ribbon light: strongest at the focused quad, symmetric, fades smoothly, follows the focus both ways", () => {
  assert.equal(pulseWeight(100, 100), 1);
  assert.ok(Math.abs(pulseWeight(90, 100) - pulseWeight(110, 100)) < 1e-12);
  assert.ok(pulseWeight(100, 100) > pulseWeight(105, 100) && pulseWeight(105, 100) > pulseWeight(120, 100));
  assert.ok(pulseWeight(200, 100) < 0.001 && pulseWeight(0, -1e9) === 0);
  // moving the focus forwards or backwards moves the bright quad with it
  const peak = (c) => [...Array(400).keys()].reduce((b, i) => (pulseWeight(i, c) > pulseWeight(b, c) ? i : b), 0);
  assert.equal(peak(250), 250); assert.equal(peak(120), 120);
  assert.equal(pulseWeight(NaN, 5), 0); assert.equal(pulseWeight(5, 5, 0), 0);
});
test("ribbon thickness: bounded, thinner when far or seen from behind, safe with bad input", () => {
  assert.ok(edgeThickness(1, 1) > edgeThickness(0.2, 1) && edgeThickness(1, 1) > edgeThickness(1, 0.1));
  assert.ok(edgeThickness(1, 1) <= 2.6 + 1e-9 && edgeThickness(0, 0) > 0);
  assert.ok(Number.isFinite(edgeThickness(NaN, undefined)));
  const strip = readFileSync(new URL("../dashboard-strip.js", import.meta.url), "utf8");
  assert.match(strip, /if \(effects && !lite && dark\) \{ \/\/ thickness/);
  assert.match(strip, /pulseWeight\(q\.i, q\.fqr \+ ptr\.x \* 14, 11\)/);
});

import { dollyFor, MAX_DOLLY } from "../lib/pointer.js";
test("camera dolly: none at rest, small and bounded when travelling fast, the same both directions, safe with bad input", () => {
  assert.equal(dollyFor(0), 1);
  assert.ok(dollyFor(5) < 1 && dollyFor(5) > dollyFor(30));
  assert.equal(dollyFor(1e6), 1 - MAX_DOLLY);
  assert.equal(dollyFor(-12), dollyFor(12));       // scrolling back gives the same breathing
  assert.ok(MAX_DOLLY <= 0.05);
  for (const bad of [NaN, undefined, null, Infinity]) assert.ok(dollyFor(bad) >= 1 - MAX_DOLLY && dollyFor(bad) <= 1);
  const strip = readFileSync(new URL("../dashboard-strip.js", import.meta.url), "utf8");
  assert.match(strip, /focal: fit\.focal \* dolly/); assert.match(strip, /dolly === 1;/);
  assert.match(strip, /effects && !reduce\(\) && !drag \? dollyFor\(m\.vel\) : 1/);
});
