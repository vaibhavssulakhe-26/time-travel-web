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

// ---- Strip / Flow zoom: zooming out shows more of the ribbon
import { readFileSync } from "node:fs";
import { stripZoomBy, stripCount, clampStripZoom, stripZoomText, STRIP_BASE, STRIP_COUNT_MAX, STRIP_ZOOM_MAX } from "../lib/zoom.js";

test("strip zoom: 1 = the usual 60 pages, zooming out shows more, capped at 300 drawn", () => {
  assert.equal(STRIP_BASE, 60); assert.equal(STRIP_ZOOM_MAX * STRIP_BASE, STRIP_COUNT_MAX);
  assert.equal(stripCount(1), 60);
  const out = stripZoomBy(1, 0.8);               // factor < 1 = zoom out
  assert.ok(out > 1 && stripCount(out) > 60);
  assert.ok(stripZoomBy(out, 1.25) < out);       // zoom in again shows fewer
  close(stripZoomBy(stripZoomBy(1, 0.8), 1.25), 1);
  assert.equal(stripZoomBy(1, 1.25), 1);         // already at the closest level
  assert.equal(stripZoomBy(4.9, 0.1), STRIP_ZOOM_MAX);
  assert.equal(stripCount(STRIP_ZOOM_MAX), 300); assert.equal(stripCount(99), 300);
  assert.equal(stripCount(3, 100), 100);         // never more pages than exist
  assert.equal(stripCount(1, 0), 0);
});

test("strip zoom: bad input is safe", () => {
  assert.equal(clampStripZoom(NaN), 1); assert.equal(clampStripZoom(-5), 1);
  assert.equal(stripZoomBy(NaN, 0.8) > 1, true);
  assert.equal(stripZoomBy(2, NaN), 2); assert.equal(stripZoomBy(2, 0), 2); assert.equal(stripZoomBy(2, -1), 2);
  assert.equal(stripZoomText(1, 60, 500), "");
  assert.match(stripZoomText(2, 120, 500), /Zoomed out: 120 of 500 pages/);
});

test("strip zoom is wired: Ctrl+wheel/pinch and the buttons zoom the Strip, the plain wheel still travels", () => {
  const strip = readFileSync(new URL("../dashboard-strip.js", import.meta.url), "utf8");
  const js = readFileSync(new URL("../dashboard.js", import.meta.url), "utf8");
  assert.match(strip, /if \(e\.ctrlKey\) \{ api\.zoomAt\(wheelFactor\(e\.deltaY, e\.deltaMode, true\), e\.clientX, e\.clientY\); return; \}/);
  assert.match(strip, /windowAround\(all, anchor, stripCount\(zoom\)\)/);
  assert.match(js, /strip\.zoomBy\(stepFactor\(1\)\)/); assert.match(js, /strip\.zoomBy\(stepFactor\(-1\)\)/); assert.match(js, /strip\.zoomMax\(\)/);
  assert.match(js, /\$\("treeTools"\)\.hidden = v === "list" \|\| v === "strip"/);
  assert.ok(!/storage/.test(strip.slice(strip.indexOf("zoomBy(factor)"), strip.indexOf("getZoom"))), "zooming never writes settings");
});
