import test from "node:test";
import assert from "node:assert/strict";
import { clampZoom, stepFactor, wheelFactor, zoomAbout, fitToBounds, MIN_ZOOM, MAX_ZOOM, FIT_MIN } from "../lib/zoom.js";

const close = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) < e, `${a} vs ${b}`);
const screenOf = (v, wx, wy) => [wx * v.scale + v.tx, wy * v.scale + v.ty];

test("clampZoom limits and survives bad numbers", () => {
  assert.equal(clampZoom(0.01), MIN_ZOOM);
  assert.equal(clampZoom(99), MAX_ZOOM);
  assert.equal(clampZoom(1.3), 1.3);
  assert.equal(clampZoom(NaN), 1);
  assert.equal(clampZoom(Infinity), 1);
  assert.equal(clampZoom(undefined), 1);
});

test("step factors are inverse and visible", () => {
  assert.equal(stepFactor(1), 1.25);
  close(stepFactor(-1) * stepFactor(1), 1);
});

test("wheel factor: direction, pinch gain, line mode, bounded", () => {
  assert.ok(wheelFactor(-100) > 1);
  assert.ok(wheelFactor(100) < 1);
  assert.equal(wheelFactor(0), 1);
  assert.ok(wheelFactor(-5, 0, true) > wheelFactor(-5, 0, false)); // pinch is stronger
  assert.ok(wheelFactor(-3, 1) > wheelFactor(-3, 0)); // lines count more than pixels
  assert.ok(Number.isFinite(wheelFactor(1e9, 0, true)) && wheelFactor(1e9, 0, true) > 0);
  assert.equal(wheelFactor(NaN), 1);
});

test("zoomAbout keeps the point under the cursor fixed", () => {
  const v = { scale: 1, tx: 40, ty: -10 };
  const wx = (300 - v.tx) / v.scale, wy = (200 - v.ty) / v.scale; // world point under screen (300, 200)
  const n = zoomAbout(v, 1.25, 300, 200);
  assert.equal(n.scale, 1.25);
  const [sx, sy] = screenOf(n, wx, wy);
  close(sx, 300); close(sy, 200);
  const back = zoomAbout(n, 1 / 1.25, 300, 200);
  close(back.scale, 1); close(back.tx, v.tx); close(back.ty, v.ty);
});

test("zoomAbout respects limits and never blocks zoom-out after Fit", () => {
  assert.equal(zoomAbout({ scale: 2.4, tx: 0, ty: 0 }, 10, 0, 0).scale, MAX_ZOOM);
  assert.equal(zoomAbout({ scale: 0.11, tx: 0, ty: 0 }, 0.01, 0, 0).scale, MIN_ZOOM);
  const low = zoomAbout({ scale: 0.05, tx: 0, ty: 0 }, 0.8, 0, 0); // fitted below the limit: out must not jump up
  assert.ok(low.scale <= 0.05);
  assert.ok(zoomAbout({ scale: 0.05, tx: 0, ty: 0 }, 1.25, 0, 0).scale > 0.05); // in works
  assert.equal(zoomAbout({ scale: NaN, tx: NaN, ty: NaN }, 1.25, 10, 10).scale, 1.25);
  assert.ok(Number.isFinite(zoomAbout({ scale: NaN, tx: NaN, ty: NaN }, NaN, 10, 10).tx));
});

test("fitToBounds puts everything inside the view, centred", () => {
  const v = fitToBounds(4000, 1000, 800, 600, { pad: 30 });
  assert.ok(v.scale < 1);
  const w = 4000 * v.scale, h = 1000 * v.scale;
  assert.ok(v.tx >= 30 - 1e-9 && v.tx + w <= 800 - 30 + 1e-9);
  assert.ok(v.ty >= 30 - 1e-9 && v.ty + h <= 600 - 30 + 1e-9);
  close(v.tx, (800 - w) / 2); close(v.ty, (600 - h) / 2);
  const tall = fitToBounds(300, 9000, 800, 600);
  assert.ok(9000 * tall.scale <= 600 - 60 + 1e-9);
});

test("fitToBounds: small worlds are not enlarged, huge ones still fit, bad input is safe", () => {
  assert.equal(fitToBounds(100, 100, 800, 600).scale, 1);
  const huge = fitToBounds(40000, 40000, 800, 600);
  assert.ok(huge.scale >= FIT_MIN);
  assert.deepEqual(fitToBounds(0, 0, 800, 600), { scale: 1, tx: 30, ty: 30 });
  assert.deepEqual(fitToBounds(100, 100, 0, 0), { scale: 1, tx: 30, ty: 30 });
});
