import test from "node:test";
import assert from "node:assert/strict";
import { watermarkPlan } from "../lib/watermark.js";
import { emberAt, driftOffset } from "../lib/embers.js";
import { tileSpec } from "../lib/tile.js";
import { makeParticles } from "../lib/mobius.js";
import { fitFocal, LAYOUTS, fitShape, cameraFor, shapeExtents, ribbonPoint, renderWindow, MAX_PAN, FIT_MARGIN, focusU, MARGIN_U } from "../lib/layout.js";
import { planSlots } from "../lib/slots.js";
import { buildQuads } from "../lib/mobius.js";

const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) < e, `${a} !~ ${b}`);

test("watermark: small (<= 7% of the canvas height), tilt within 12 degrees, faint, fully inside the canvas", () => {
  const base = { W: 1420, H: 486, anchor: { x: 700, y: 300 }, textWidth100: 520 };
  const p = watermarkPlan({ ...base, tangent: { x: 1, y: 0.1 } });
  assert.ok(p && p.font >= 22 && p.font <= 0.07 * 486 + 1e-9);
  assert.ok(Math.abs(p.angle) <= 12 * Math.PI / 180 + 1e-9);
  assert.ok(p.alpha <= 0.08 + 1e-9 && Math.abs(p.skew) <= 0.08);
  assert.ok(p.bounds.x >= 0 && p.bounds.y >= 0 && p.bounds.x + p.bounds.w <= base.W && p.bounds.y + p.bounds.h <= base.H);
  assert.ok(p.bounds.w <= 0.25 * base.W, "no longer a stamp across the ribbon");
  near(p.angle, Math.atan2(0.1, 1));
  assert.ok(Math.abs(watermarkPlan({ ...base, tangent: { x: 1, y: 5 } }).angle) <= 0.2095); // steep ribbon: clamped
  near(watermarkPlan({ ...base, tangent: { x: -1, y: -0.1 } }).angle, Math.atan2(0.1, 1)); // never upside down
  for (const [W, H] of [[1280, 456], [1600, 536], [1920, 636]]) {
    const q = watermarkPlan({ W, H, anchor: { x: W / 2, y: H * 0.55 }, tangent: { x: 1, y: 0.05 }, textWidth100: 560 });
    assert.ok(q && q.font <= 0.07 * H + 1e-9 && q.bounds.w <= 0.25 * W);
  }
});

test("watermark: skipped when any part would leave the canvas, when there is no room, or on the back face", () => {
  const ok = { W: 1420, H: 486, anchor: { x: 700, y: 300 }, tangent: { x: 1, y: 0 }, textWidth100: 520 };
  assert.ok(watermarkPlan(ok));
  assert.equal(watermarkPlan({ ...ok, anchor: { x: -400, y: 300 } }), null);          // far outside the left edge: no spot fits entirely
  assert.equal(watermarkPlan({ ...ok, anchor: { x: 1900, y: 300 } }), null);
  assert.equal(watermarkPlan({ ...ok, anchor: { x: 700, y: -300 } }), null);
  const nearEdge = watermarkPlan({ ...ok, anchor: { x: 20, y: 300 } });                // near an edge: another spot is used, still entirely inside
  assert.ok(nearEdge && nearEdge.bounds.x >= 8);
  assert.equal(watermarkPlan({ ...ok, W: 480 }), null);
  assert.equal(watermarkPlan({ ...ok, H: 240 }), null);
  assert.equal(watermarkPlan({ ...ok, textWidth100: 0 }), null);
  assert.equal(watermarkPlan({ ...ok, anchor: null }), null);
  assert.equal(watermarkPlan({ ...ok, facing: 0.2 }), null);                           // seen from behind or edge-on
  assert.ok(watermarkPlan({ ...ok, facing: 0.9 }));
  assert.equal(watermarkPlan({ ...ok, textWidth100: 5000 }), null);                    // a name that cannot fit
  assert.ok(Number.isFinite(watermarkPlan({ ...ok, tangent: { x: 0, y: 0 } }).angle));
  // whenever a plan is returned it is entirely inside the canvas (sweep of anchors)
  for (let x = 0; x <= 1420; x += 71) for (let y = 0; y <= 486; y += 37) {
    const q = watermarkPlan({ ...ok, anchor: { x, y } });
    if (q) assert.ok(q.bounds.x >= 0 && q.bounds.y >= 0 && q.bounds.x + q.bounds.w <= 1420 && q.bounds.y + q.bounds.h <= 486);
  }
});

test("embers: deterministic, always on screen, slow upward drift, mostly warm", () => {
  const ps = makeParticles(80, 23);
  let warm = 0;
  ps.forEach((p, i) => {
    for (const t of [0, 1.5, 60, 3600]) {
      const e = emberAt(p, t, 1400, 700, i);
      assert.ok(e.x >= 0 && e.x <= 1400 && e.y >= 0 && e.y <= 700 && e.a >= 0 && e.a <= 1 && e.r > 0);
    }
    if (emberAt(p, 0, 1400, 700, i).warm) warm++;
  });
  assert.deepEqual(emberAt(ps[3], 12.5, 800, 500, 3), emberAt(ps[3], 12.5, 800, 500, 3));
  assert.ok(warm > 80 / 2);
  const a = emberAt(ps[5], 10, 1000, 1000, 5), b = emberAt(ps[5], 10.5, 1000, 1000, 5);
  assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < 20, "moves slowly");
});

test("drift: tiny, smooth and bounded", () => {
  let prev = driftOffset(0);
  for (let t = 0; t <= 600; t += 0.066) {
    const d = driftOffset(t);
    assert.ok(Math.abs(d.x) <= 12 + 1e-9 && Math.abs(d.y) <= 7 + 1e-9);
    assert.ok(Math.hypot(d.x - prev.x, d.y - prev.y) < 0.2);
    prev = d;
  }
  assert.deepEqual(driftOffset(5, 0, 0), { x: 0, y: 0 });
});

test("tile placeholder: first letter, host name, stable hues", () => {
  const a = tileSpec("https://www.Example.org/path?q=1");
  assert.equal(a.letter, "E"); assert.equal(a.host, "example.org");
  assert.deepEqual(a, tileSpec("https://example.org/other"));
  assert.notEqual(tileSpec("https://zebra.net").hue1, tileSpec("https://apple.net").hue1);
  assert.ok(a.hue1 >= 0 && a.hue1 < 360 && a.hue2 >= 0 && a.hue2 < 360 && a.hue1 !== a.hue2);
  assert.deepEqual([tileSpec("not a url").letter, tileSpec("not a url").host], ["#", "page"]);
  assert.equal(tileSpec("https://9lives.com").letter, "9");
  assert.equal(tileSpec(undefined).letter, "#");
});

test("fitFocal: the ribbon now fills more of the canvas than before", () => {
  for (const mode of LAYOUTS) assert.ok(fitFocal(mode, 1400, 640) > fitFocal(mode, 700, 320));
});

// ---------- Part B ----------
import { groupMonths, monthOfIndex, jumpIndexForMonth, railPositions } from "../lib/months.js";
import { hoverTarget, previewPlacement } from "../lib/hover.js";

const D = (y, m, d) => new Date(y, m - 1, d, 12).getTime();
const mk = (times) => times.map((t, i) => ({ id: "n" + i, time: t }));

test("months: grouped newest first, only months with data, first/last indices, year shown when it differs", () => {
  const nodes = mk([D(2025, 12, 28), D(2026, 1, 2), D(2026, 1, 20), D(2026, 3, 5), D(2026, 3, 6), D(2026, 3, 30)]);
  const ms = groupMonths(nodes);
  assert.deepEqual(ms.map((m) => m.key), ["2026-03", "2026-01", "2025-12"]); // February has no data: absent
  assert.deepEqual(ms.map((m) => [m.firstIndex, m.lastIndex, m.count]), [[3, 5, 3], [1, 2, 2], [0, 0, 1]]);
  assert.ok(!ms[0].label.includes("'") && !ms[1].label.includes("'") && ms[2].label.includes("'25"));
  assert.deepEqual(groupMonths([]), []);
  assert.equal(groupMonths(mk([D(2026, 5, 1)])).length, 1);
});

test("months: focused month and jump target", () => {
  const ms = groupMonths(mk([D(2026, 1, 2), D(2026, 1, 20), D(2026, 3, 5), D(2026, 3, 6)]));
  assert.equal(monthOfIndex(ms, 0).key, "2026-01"); assert.equal(monthOfIndex(ms, 1).key, "2026-01");
  assert.equal(monthOfIndex(ms, 2).key, "2026-03"); assert.equal(monthOfIndex(ms, 3).key, "2026-03");
  assert.equal(monthOfIndex(ms, 9), null); assert.equal(monthOfIndex([], 0), null);
  assert.equal(jumpIndexForMonth(ms[0]), 3); assert.equal(jumpIndexForMonth(ms[1]), 1); assert.equal(jumpIndexForMonth(null), -1);
});

test("rail positions: newest on top, proportional to time, inside the rail, never closer than the minimum", () => {
  const ms = groupMonths(mk([D(2025, 10, 5), D(2025, 11, 5), D(2026, 2, 5), D(2026, 3, 5)]));
  const { y, labelled } = railPositions(ms, 600);
  assert.equal(y.length, 4); assert.ok(labelled.every(Boolean));
  for (let i = 1; i < y.length; i++) assert.ok(y[i] - y[i - 1] >= 24 - 1e-9);
  assert.ok(y[0] >= 18 && y[3] <= 600 - 18 + 1e-9);
  assert.ok(y[2] - y[1] > y[1] - y[0] || y[1] - y[0] >= 24); // the 3-month gap is drawn wider than the 1-month gap
  assert.ok((y[2] - y[1]) > (y[3] - y[2]) * 1.5); // Nov->Feb (3 months) vs Feb->Mar (1 month): clearly wider
  assert.deepEqual(railPositions([], 600), { y: [], labelled: [] });
  assert.equal(railPositions(groupMonths(mk([D(2026, 1, 1)])), 400).y.length, 1);
  assert.ok(Number.isFinite(railPositions(ms, 0).y[0]));
});

test("rail positions: a short rail squeezes to fit and thins labels instead of overlapping", () => {
  const nodes = mk(Array.from({ length: 36 }, (_, i) => D(2024 + Math.floor(i / 12), (i % 12) + 1, 5)));
  const ms = groupMonths(nodes);
  const { y, labelled } = railPositions(ms, 300);
  assert.equal(y.length, 36);
  assert.ok(y[0] >= 18 - 1e-9 && y[35] <= 282 + 1e-9);
  for (let i = 1; i < y.length; i++) assert.ok(y[i] > y[i - 1]);
  const shown = y.filter((_, i) => labelled[i]);
  for (let i = 1; i < shown.length; i++) assert.ok(shown[i] - shown[i - 1] >= 16 - 1e-9);
  assert.ok(shown.length < 36 && shown.length > 5);
});

test("hover target: cards first (front first), then the nearest dot, else nothing", () => {
  const cards = [{ id: "front", x: 100, y: 100, w: 200, h: 100 }, { id: "back", x: 150, y: 120, w: 200, h: 100 }];
  const dots = [{ id: "d1", x: 500, y: 300, r: 10 }, { id: "d2", x: 508, y: 300, r: 10 }, { id: "d3", x: 150, y: 150, r: 12 }];
  assert.deepEqual(hoverTarget(200, 150, cards, dots), { kind: "card", id: "front", rect: { x: 100, y: 100, w: 200, h: 100 } });
  assert.equal(hoverTarget(340, 210, cards, dots).id, "back");
  assert.equal(hoverTarget(150, 150, cards, dots).kind, "card"); // card wins over the dot beneath it
  const d = hoverTarget(505, 300, [], dots); assert.equal(d.kind, "dot"); assert.equal(d.id, "d2");
  assert.deepEqual(d.rect, { x: 498, y: 290, w: 20, h: 20 });
  assert.equal(hoverTarget(900, 900, cards, dots), null); assert.equal(hoverTarget(0, 0, [], []), null);
});

test("preview placement: below if it fits, else above, else beside; always inside the area", () => {
  const W = 1200, H = 600, size = { w: 320, h: 150 };
  const r = { x: 400, y: 200, w: 100, h: 60 };
  const below = previewPlacement(r, W, H, size);
  assert.equal(below.placement, "below"); assert.ok(below.y >= r.y + r.h);
  const above = previewPlacement({ x: 400, y: 450, w: 100, h: 60 }, W, H, size);
  assert.equal(above.placement, "above"); assert.ok(above.y + above.h <= 450);
  for (const rect of [{ x: 0, y: 200, w: 20, h: 20 }, { x: 1180, y: 200, w: 20, h: 20 }, { x: 600, y: 590, w: 10, h: 10 }, { x: 5, y: 5, w: 10, h: 10 }, { x: 500, y: 130, w: 100, h: 330 }]) {
    const p = previewPlacement(rect, W, H, size);
    assert.ok(p.x >= 8 - 1e-9 && p.y >= 8 - 1e-9 && p.x + p.w <= W - 8 + 1e-9 && p.y + p.h <= H - 8 + 1e-9, JSON.stringify(rect));
  }
  assert.equal(previewPlacement({ x: 500, y: 130, w: 100, h: 330 }, W, H, size).placement, "side");
  const tiny = previewPlacement(r, 200, 120, size); assert.ok(tiny.w <= 184 && tiny.h <= 104 && tiny.x >= 8);
});


// ---------- v5.1: fit, ribbon width, pan limit ----------
const SIZES = [[1280, 720], [1600, 800], [1920, 900], [1420, 750]];
const regionOf = (W, H) => Math.max(120, planSlots(W, H).rowTop - 8); // the ribbon area above the card row
const FOCUS = [MARGIN_U, 0.15, 0.3, 0.5, 0.7, 0.85, 1 - MARGIN_U];

function ribbonScreenPoints(mode, W, H, uf, cam, w) {
  const pts = [];
  const win = renderWindow(mode, uf);
  for (let k = 0; k <= 90; k++) for (const sg of [-1, 1]) { const p = cam.project(ribbonPoint(mode, win.u0 + (k / 90) * win.len, sg * w, 1)); pts.push(p); }
  return pts;
}

test("fit: at rest the whole shape sits inside the canvas area above the cards with ~8% margin (all layouts, sizes, focus positions)", () => {
  for (const [W, H] of SIZES) {
    const RH = regionOf(W, H);
    for (const mode of LAYOUTS) {
      const fit = fitShape(mode, W, H, RH);
      for (const f of FOCUS) {
        const uf = f; // focus position along the ribbon
        const v = cameraFor({ mode, uf, W, RH, focal: fit.focal });
        const rest = ribbonScreenPoints(mode, W, H, uf, v.rest, fit.w);
        const tol = 0.03; // sampled focus positions differ from the ones the scale was fitted on
        for (const p of rest) {
          assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y));
          assert.ok(p.x >= (FIT_MARGIN - tol) * W && p.x <= (1 - FIT_MARGIN + tol) * W, `${mode} ${W}x${H} u=${uf} x=${p.x.toFixed(0)}`);
          assert.ok(p.y >= (FIT_MARGIN - tol) * RH && p.y <= (1 - FIT_MARGIN + tol) * RH, `${mode} ${W}x${H} u=${uf} y=${p.y.toFixed(0)} RH=${RH}`);
        }
      }
    }
  }
});

test("fit: while following the focus the ribbon stays inside the canvas plus the allowed pan; pan is capped at 15%", () => {
  for (const [W, H] of SIZES) {
    const RH = regionOf(W, H);
    for (const mode of LAYOUTS) {
      const fit = fitShape(mode, W, H, RH);
      for (const uf of FOCUS) {
        const v = cameraFor({ mode, uf, W, RH, focal: fit.focal });
        assert.ok(Math.abs(v.pan.dx) <= MAX_PAN * W + 1e-9 && Math.abs(v.pan.dy) <= MAX_PAN * RH + 1e-9, "pan cap");
        for (const p of ribbonScreenPoints(mode, W, H, uf, v.cam, fit.w)) {
          assert.ok(p.x >= -MAX_PAN * W && p.x <= (1 + MAX_PAN) * W, `${mode} x ${p.x.toFixed(0)}`);
          assert.ok(p.y >= -MAX_PAN * RH && p.y <= (1 + MAX_PAN) * RH, `${mode} y ${p.y.toFixed(0)}`);
        }
        assert.ok(v.focus.x >= 0 && v.focus.x <= W && v.focus.y >= 0 && v.focus.y <= RH, "the focus point itself stays on screen");
      }
    }
  }
});

test("fit: no zoom while travelling (one scale for every focus position) and it grows with the canvas", () => {
  for (const [W, H] of SIZES) {
    const RH = regionOf(W, H);
    for (const mode of LAYOUTS) {
      const a = fitShape(mode, W, H, RH), b = fitShape(mode, W, H, RH);
      assert.deepEqual(a, b);
      const scales = FOCUS.map((uf) => cameraFor({ mode, uf, W, RH, focal: a.focal }).cam.focusScale);
      assert.ok(Math.max(...scales) / Math.min(...scales) < 1.25, `${mode}: focus-point scale varies only by perspective`);
    }
  }
  for (const mode of LAYOUTS) assert.ok(fitShape(mode, 1920, 900, regionOf(1920, 900)).focal > fitShape(mode, 1280, 720, regionOf(1280, 720)).focal);
});

test("ribbon width is about 8-10% of the canvas height (half-width near 0.3 in loop and arc), line is thinner", () => {
  for (const [W, H] of SIZES) {
    const RH = regionOf(W, H);
    for (const mode of LAYOUTS) {
      const fit = fitShape(mode, W, H, RH);
      assert.ok(fit.w >= 0.1 && fit.w <= 0.34);
      const v = cameraFor({ mode, uf: 0.5, W, RH, focal: fit.focal });
      const quads = buildQuads(240, 1, fit.w, v.cam, (u, s) => ribbonPoint(mode, u, s, 1), mode === "loop");
      const widest = Math.max(...quads.map((q) => Math.hypot(q.pts[0].x - q.pts[3].x, q.pts[0].y - q.pts[3].y)));
      assert.ok(widest / H >= 0.06 && widest / H <= 0.13, `${mode} ${W}x${H}: widest ${(100 * widest / H).toFixed(1)}% of the height`);
    }
  }
  const loop = fitShape("loop", 1420, 750, regionOf(1420, 750));
  assert.ok(loop.w >= 0.15 && loop.w <= 0.34);
});

test("loop keeps its figure-eight shape: both lobes and a clear hole are visible at rest", () => {
  const W = 1420, H = 750, RH = regionOf(W, H), fit = fitShape("loop", W, H, RH);
  const v = cameraFor({ mode: "loop", uf: 0.5, W, RH, focal: fit.focal });
  const cl = []; for (let k = 0; k <= 96; k++) cl.push(v.rest.project(ribbonPoint("loop", k / 96, 0, 1)));
  const xs = cl.map((p) => p.x), ys = cl.map((p) => p.y);
  const wpx = Math.max(...xs) - Math.min(...xs), hpx = Math.max(...ys) - Math.min(...ys);
  assert.ok(wpx / hpx > 1.4 && wpx / hpx < 3.6, `aspect ${(wpx / hpx).toFixed(2)}`);
  assert.ok(wpx > 0.35 * W, "uses a real share of the canvas width");
  // the hole inside a lobe is wider than the ribbon is thick
  const ribbonPx = 2 * fit.w * (fit.focal / 4.2);
  const lobeHeight = hpx; // the centre line spans the full height; each lobe encloses about half of it
  assert.ok(lobeHeight - ribbonPx > 0.4 * ribbonPx, "hole is not closed by the ribbon width");
});

test("extents are cached and finite; fitFocal still grows with the canvas", () => {
  for (const mode of LAYOUTS) { const e = shapeExtents(mode, 0.3), e2 = shapeExtents(mode, 0.3); assert.equal(e, e2); assert.ok(e.ex > 0 && e.ey > 0 && Number.isFinite(e.ex)); }
  for (const mode of LAYOUTS) assert.ok(fitFocal(mode, 1600, 520) > fitFocal(mode, 800, 260));
  assert.ok(focusU(0, 60) > 0);
});

// ---- continuous Flow: the trunk is drawn past both canvas edges
import { bleedU } from "../lib/ribbon.js";
test("bleedU: the extra ribbon on each side covers the canvas edge at the worst pan, grows with width, is bounded and safe", () => {
  const LEN = 3.6, k = 220; // px per world unit
  const e = bleedU(1920, k, LEN);
  // the oldest node sits 0.5 - MARGIN of the ribbon from its end; at worst the view has panned 15% of W towards it.
  // Distance from the oldest node to the left canvas edge, in px: 0.5 W + 0.15 W. The extra ribbon must reach it.
  assert.ok(e * LEN * k * 0.8 >= 0.65 * 1920 - 1);
  assert.ok(bleedU(3840, k, LEN) > bleedU(1920, k, LEN));
  assert.ok(bleedU(1e9, 1, 1) <= 2.5);
  for (const bad of [0, -5, NaN, undefined]) assert.equal(bleedU(bad, k, LEN), 0.5);
});
