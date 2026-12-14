import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { zoomCamera, zoomPoint, zoomAbout, clampTranslation, percentOf, ZV_MIN, ZV_MAX } from "../lib/zoomcam.js";
import { makeCamera, buildQuads } from "../lib/mobius.js";

const src = (f) => readFileSync(new URL("../" + f, import.meta.url), "utf8");
const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) < e, `${a} vs ${b}`);
const W = 1400, H = 700;

test("flat zoom: the point under the cursor stays under the cursor, in and out, anywhere on the canvas", () => {
  for (const [px, py] of [[700, 350], [100, 80], [1300, 600], [20, 690], [1390, 10]]) {
    let s = { z: 1, tx: 0, ty: 0 };
    for (const f of [1.5, 1.4, 0.8, 1.25, 1.25]) {
      const base = { x: (px - s.tx) / s.z, y: (py - s.ty) / s.z };   // the base point currently under the cursor
      const n = zoomAbout(s, f, px, py, W, H);
      if (n.z > 1 && n.z < ZV_MAX && !(n.tx === 0 || n.ty === 0 || n.tx === W * (1 - n.z) || n.ty === H * (1 - n.z))) { const p = zoomPoint(base.x, base.y, n.z, n.tx, n.ty); near(p.x, px, 1e-6); near(p.y, py, 1e-6); }
      s = n;
    }
  }
  // an interior zoom keeps the point exactly where it was
  const a = zoomAbout({ z: 1, tx: 0, ty: 0 }, 2, 700, 350, W, H); const p = zoomPoint(700, 350, a.z, a.tx, a.ty); near(p.x, 700); near(p.y, 350);
});

test("flat zoom limits: 100% to 400%, never beyond; at 100% the translation is 0 and the picture always covers the canvas", () => {
  assert.equal(ZV_MIN, 1); assert.equal(ZV_MAX, 4);
  let s = { z: 1, tx: 0, ty: 0 };
  for (let i = 0; i < 40; i++) s = zoomAbout(s, 1.3, 1390, 5, W, H);
  assert.equal(s.z, ZV_MAX);
  assert.ok(s.tx >= W * (1 - s.z) && s.tx <= 0 && s.ty >= H * (1 - s.z) && s.ty <= 0, "covers the canvas at the corners");
  for (let i = 0; i < 40; i++) s = zoomAbout(s, 0.7, 5, 5, W, H);
  assert.deepEqual(s, { z: 1, tx: 0, ty: 0 });                            // zoomed all the way out: centred, no offset
  assert.deepEqual(zoomAbout({ z: 1, tx: 0, ty: 0 }, 0.5, 300, 300, W, H), { z: 1, tx: 0, ty: 0 }); // below 100%: unchanged
  assert.deepEqual(zoomAbout({ z: NaN, tx: NaN, ty: NaN }, NaN, 1, 1, W, H), { z: 1, tx: 0, ty: 0 });
  const c = clampTranslation(-9999, 9999, 2, W, H); assert.deepEqual(c, { tx: -W, ty: 0 });
  assert.deepEqual(clampTranslation(5, -5, 1, W, H), { tx: 0, ty: 0 });   // after a resize or at 100%
});

test("the zoom camera scales every projected point consistently (ribbon, dots and hit areas use the same projection)", () => {
  const base = makeCamera({ focusT: 3, yaw: 0, pitch: -0.3, dist: 4.2, focal: 700, width: W, height: 600, pan: 1 });
  const same = zoomCamera(base, 1, 0, 0); assert.equal(same, base);
  const z = zoomCamera(base, 2, -120, -40);
  const P = { x: 0.3, y: 0.1, z: 0.05 };
  const a = base.project(P), b = z.project(P);
  near(b.x, a.x * 2 - 120); near(b.y, a.y * 2 - 40); near(b.scale, a.scale * 2); assert.equal(b.z, a.z); assert.equal(z.focusScale, base.focusScale);
  // the ribbon's quads keep their winding (nothing flips when zoomed) and double in size
  const pf = (u, s) => ({ x: (u - 0.5) * 3, y: s * 0.3, z: 0.1 * Math.sin(u * 6) });
  const q0 = buildQuads(20, 1, 0.3, base, pf, false), q1 = buildQuads(20, 1, 0.3, z, pf, false);
  assert.equal(q0.length, q1.length);
  q0.forEach((q, i) => { assert.equal(q.facing > 0.5, q1[i].facing > 0.5); });
});

test("percentage: zoom about 100%; the page window (zoomed out) divides it", () => {
  assert.equal(percentOf(1, 1), 100); assert.equal(percentOf(2, 1), 200); assert.equal(percentOf(4, 1), 400);
  assert.equal(percentOf(1, 3), 33); assert.equal(percentOf(1, 5), 20); assert.equal(percentOf(2, 2), 100);
  assert.equal(percentOf(99, 1), 400); assert.equal(percentOf(NaN, NaN), 100);
});

test("flat Strip zoom wiring: Ctrl+wheel/pinch at the cursor, +/-, double-click, Reset, eased, no selection after a zoom, drag and keys untouched", () => {
  const s = src("dashboard-strip.js"), js = src("dashboard.js");
  assert.match(s, /zoomAt\(wheelFactor\(e\.deltaY, e\.deltaMode, true\), e\.clientX, e\.clientY\)/);
  assert.match(s, /const cam = zoomCamera\(view\.cam, zv\.z, zv\.tx, zv\.ty\)/); assert.match(s, /zoomPoint\(view\.focus\.x, view\.focus\.y, zv\.z/);
  assert.match(s, /zv = reduce\(\) \? \{ \.\.\.zvT \} : \{ z: dampTo\(zv\.z, zvT\.z, dt, 9\)/);        // eased; instant under reduced motion
  assert.match(s, /zv\.z === zvT\.z && zv\.tx === zvT\.tx && zv\.ty === zvT\.ty/);                  // the loop goes idle again
  assert.match(s, /performance\.now\(\) - zoomStamp < 280\) return;/);                                // a zoom never selects a card
  assert.match(s, /if \(zvT\.z >= ZV_MAX - 0\.02\) api\.zoomReset\(\); else api\.zoomAt\(1\.8/);
  assert.match(s, /zoomReset\(\) \{ zvT = \{ z: 1, tx: 0, ty: 0 \}/);                                  // reset: original view and the usual page window
  assert.match(s, /clampTranslation\(zvT\.tx, zvT\.ty, zvT\.z, W, H\)/);                               // handles resizing
  assert.match(s, /getZoomPercent: \(\) => percentOf\(zvT\.z, zoom\)/);
  assert.match(js, /strip\.getZoomPercent\(\)/);
  assert.match(js, /\$\("zmReset"\)\.addEventListener\("click", \(\) => \{ if \(state\.threeD && mobius\) mobius\.resetView\(\); else if \(strip\) strip\.zoomReset\(\)/);
});
