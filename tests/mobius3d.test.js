import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  R, W, T, buildMesh, surfaceAt, frameAt, normalAt, placeNodes, nodePoint, buildLinks, linkArc, bezier3, cameraPose, viewProjection, project, pickNode, particles,
  perspective, lookAt, mul, sub, dot, len, cross, norm, zoomDist, pointUnderCursor, anchorPan, fadePan, detailFor, zoomPercent, cameraBasis, followAmount, clampDist, DIST_MIN, DIST_MAX, DIST_DEFAULT, uOfProgress, U_START, U_END,
} from "../lib/mobius3d.js";
import * as SH from "../lib/mobius3dshaders.js";
import { wantsThreeD } from "../lib/views.js";

const src = (f) => readFileSync(new URL("../" + f, import.meta.url), "utf8");
const close = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} vs ${b}`);
const v3 = (arr, i) => [arr[i * 3], arr[i * 3 + 1], arr[i * 3 + 2]];

// ---------------- the geometry
test("the strip has a half twist: after one lap the width axis has turned by 180 degrees and the sides have swapped", () => {
  const f0 = frameAt(0), f2 = frameAt(Math.PI * 2);
  for (let k = 0; k < 3; k++) { close(f2.a[k], -f0.a[k]); close(f2.b[k], -f0.b[k]); close(f2.C[k], f0.C[k]); }
  const p = surfaceAt(0, 0.2, 0.03), q = surfaceAt(Math.PI * 2, -0.2, -0.03);   // the same point, reached from the other side
  for (let k = 0; k < 3; k++) close(p[k], q[k]);
  // halfway round the width axis points along z: the strip stands on its edge, so the twist is visible from outside
  const mid = frameAt(Math.PI);
  close(Math.abs(mid.a[2]), 1); close(mid.a[0], 0);
  // frames are orthonormal everywhere
  for (let i = 0; i <= 40; i++) { const f = frameAt((i / 40) * Math.PI * 2); close(len(f.a), 1); close(len(f.b), 1); close(dot(f.a, f.b), 0); close(dot(f.a, f.e), Math.cos(i / 40 * Math.PI), 1e-9); }
});

function mergedTopology(mesh) {
  const ids = new Map(); const key = (i) => [0, 1, 2].map((k) => Math.round(mesh.positions[i * 3 + k] * 1e5)).join(",");
  const id = (i) => { const k = key(i); if (!ids.has(k)) ids.set(k, ids.size); return ids.get(k); };
  const edges = new Map();
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const v = [0, 1, 2].map((k) => id(mesh.indices[t + k]));
    for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) { const e = Math.min(v[a], v[b]) + "-" + Math.max(v[a], v[b]); edges.set(e, (edges.get(e) || 0) + 1); }
  }
  return { V: ids.size, E: edges.size, F: mesh.triangleCount, edgeCounts: [...edges.values()] };
}
test("the mesh is one closed surface: every edge is shared by exactly two triangles and the Euler characteristic is 0 (a torus-like solid)", () => {
  for (const [N, K] of [[24, 2], [60, 3], [240, 6]]) {
    const t = mergedTopology(buildMesh({ N, K }));
    assert.ok(t.edgeCounts.every((c) => c === 2), `N=${N}: open or non-manifold edges`);
    assert.equal(t.V - t.E + t.F, 0);
  }
});

test("the mesh is valid for WebGL: sizes, index range (16-bit), unit normals, outward-facing triangles, uv ranges", () => {
  const m = buildMesh({ N: 240, K: 6 });
  assert.equal(m.vertexCount, 240 * 4 * 7); assert.equal(m.positions.length, m.vertexCount * 3); assert.equal(m.normals.length, m.vertexCount * 3); assert.equal(m.uvs.length, m.vertexCount * 3);
  assert.ok(m.vertexCount < 65536, "fits Uint16 indices");
  assert.equal(m.indices.length, m.triangleCount * 3);
  assert.ok(m.indices.every((i) => i < m.vertexCount));
  let bad = 0, degenerate = 0;
  for (let t = 0; t < m.indices.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => v3(m.positions, m.indices[t + k]));
    const g = cross(sub(b, a), sub(c, a));
    if (len(g) < 1e-12) degenerate++;
    const n = [0, 1, 2].reduce((s, k) => { const nn = v3(m.normals, m.indices[t + k]); return [s[0] + nn[0], s[1] + nn[1], s[2] + nn[2]]; }, [0, 0, 0]);
    if (dot(g, n) <= 0) bad++;
  }
  assert.equal(bad, 0, "a triangle faces inwards"); assert.equal(degenerate, 0);
  for (let i = 0; i < m.vertexCount; i += 17) { close(len(v3(m.normals, i)), 1, 1e-5); const u = m.uvs[i * 3], e = m.uvs[i * 3 + 1], a = m.uvs[i * 3 + 2]; assert.ok(u >= 0 && u < Math.PI * 2 && e >= 0 && e <= 1 && a >= -1 - 1e-9 && a <= 1 + 1e-9); }
  // bounds: the ring radius plus the half width, and the thickness
  let maxR = 0, maxZ = 0; for (let i = 0; i < m.vertexCount; i++) { const p = v3(m.positions, i); maxR = Math.max(maxR, Math.hypot(p[0], p[1])); maxZ = Math.max(maxZ, Math.abs(p[2])); }
  assert.ok(maxR <= R + W + T + 1e-6 && maxR >= R); assert.ok(maxZ <= W + T + 1e-6 && maxZ >= W * 0.9);
  // the strip has thickness: opposite faces are 2T apart at u = 0
  assert.ok(len(sub(surfaceAt(0.5, 0, T), surfaceAt(0.5, 0, -T))) > 2 * T * 0.99 && T <= 0.02, "a thin glass ribbon with real thickness");
});

// ---------------- nodes, links, camera
test("nodes sit on the strip in time order, away from the seam, on the camera-facing face, deterministic", () => {
  const nodes = Array.from({ length: 40 }, (_, i) => ({ id: "n" + i, parentId: i % 5 ? "n" + (i - 1) : null }));
  const placed = placeNodes(nodes);
  assert.equal(placed.length, 40);
  for (let i = 1; i < placed.length; i++) assert.ok(placed[i].u > placed[i - 1].u, "chronological order along the ring");
  assert.ok(placed[0].u >= U_START && placed[39].u <= U_END);
  assert.ok(U_START > 0.1 && U_END < Math.PI * 2 - 0.1, "a gap at the seam separates the oldest from the newest page");
  for (const p of placed) {
    const f = frameAt(p.u), rel = sub(p.pos, f.C);
    assert.ok(dot(rel, p.normal) > T, "above the face it sits on"); assert.ok(Math.abs(dot(rel, f.a)) <= W);
    assert.ok(dot(p.normal, [f.e[0], f.e[1], f.e[2] + 0.6]) >= 0, "on the face that points outwards and upwards, towards the camera");
    close(len(p.normal), 1, 1e-9);
  }
  assert.deepEqual(placeNodes(nodes), placed);
  assert.equal(nodePoint(0, 1).p, 0.5); assert.deepEqual(placeNodes([]), []);
  close(uOfProgress(0), U_START); close(uOfProgress(1), U_END); close(uOfProgress(NaN), U_START); close(uOfProgress(9), U_END);
});

test("links join connected pages only, as arcs that start and end on the nodes and rise above the surface", () => {
  const nodes = [{ id: "a", parentId: null }, { id: "b", parentId: "a" }, { id: "c", parentId: "b" }, { id: "d", parentId: "zzz" }, { id: "e", parentId: "e" }];
  const placed = placeNodes(nodes);
  const links = buildLinks(nodes, placed);
  assert.deepEqual(links.map((l) => [l.from, l.to]), [["a", "b"], ["b", "c"]]); // no invented links; unknown and self parents are ignored
  for (const l of links) {
    const a = placed.find((p) => p.id === l.from), b = placed.find((p) => p.id === l.to);
    for (let k = 0; k < 3; k++) { close(l.points[0][k], a.pos[k]); close(l.points[l.points.length - 1][k], b.pos[k]); }
    const mid = l.points[Math.floor(l.points.length / 2)], chord = [(a.pos[0] + b.pos[0]) / 2, (a.pos[1] + b.pos[1]) / 2, (a.pos[2] + b.pos[2]) / 2];
    assert.ok(len(sub(mid, chord)) > 0.03, "the arc rises above the chord");
  }
  assert.deepEqual(bezier3([0, 0, 0], [1, 1, 1], [2, 0, 0], 0), [0, 0, 0]); assert.deepEqual(bezier3([0, 0, 0], [1, 1, 1], [2, 0, 0], 9), [2, 0, 0]);
  assert.equal(linkArc(placed[0], placed[1], 6).points.length, 7);
});

test("camera: zoom limits, follow amount, looks at the focused part, projection puts the target in the middle", () => {
  assert.equal(clampDist(NaN), DIST_DEFAULT); assert.equal(clampDist(0), DIST_MIN); assert.equal(clampDist(99), DIST_MAX);
  assert.ok(zoomDist(3, 1.25) < 3 && zoomDist(3, 0.8) > 3);                     // factor > 1 zooms in
  assert.equal(zoomDist(DIST_MIN, 5), DIST_MIN); assert.equal(zoomDist(DIST_MAX, 0.1), DIST_MAX); assert.equal(zoomDist(3, 0), 3);
  assert.ok(followAmount(DIST_MIN) > followAmount(DIST_DEFAULT) && followAmount(DIST_MAX) === 0 && followAmount(DIST_MIN) <= 0.85);
  const pose = cameraPose({ focusU: 2, dist: 3 });
  close(len(sub(pose.eye, pose.target)), 3, 1e-9);
  const vp = viewProjection(pose, 1000, 600);
  const s = project(vp, pose.target, 1000, 600);
  close(s.x, 500, 1e-6); close(s.y, 300, 1e-6); assert.ok(s.front && s.depth > 0 && s.depth < 1);
  // zoomed out, the whole ring fits in the view; zoomed in, it does not
  const far = viewProjection(cameraPose({ focusU: 2, dist: DIST_MAX }), 1000, 600);
  let inside = 0, total = 0; for (let i = 0; i < 60; i++) { const p = project(far, surfaceAt(i / 60 * Math.PI * 2, 0, 0), 1000, 600); total++; if (p.x >= 0 && p.x <= 1000 && p.y >= 0 && p.y <= 600) inside++; }
  assert.equal(inside, total, "the whole strip is visible at the greatest distance");
  const widthAt = (d) => { const v = viewProjection(cameraPose({ focusU: 2, dist: d }), 1000, 600); const p = project(v, surfaceAt(2, -W, 0), 1000, 600), q = project(v, surfaceAt(2, W, 0), 1000, 600); return Math.hypot(p.x - q.x, p.y - q.y); };
  assert.ok(widthAt(DIST_MIN) > 3 * widthAt(DIST_MAX), "zooming in makes the strip several times bigger on screen");
  assert.ok(widthAt(DIST_DEFAULT) > widthAt(4) && widthAt(4) > widthAt(DIST_MAX));
  // the camera follows the timeline: different focus, different eye
  assert.notDeepEqual(cameraPose({ focusU: 1, dist: 3 }).eye, cameraPose({ focusU: 4, dist: 3 }).eye);
});

test("close-up: at the default distance the strip dominates the view (it covers most of the width)", () => {
  const vp = viewProjection(cameraPose({ focusU: Math.PI, dist: DIST_DEFAULT }), 1400, 800);
  let minX = Infinity, maxX = -Infinity;
  for (let i = 0; i < 120; i++) for (const p of [-W, W]) { const s = project(vp, surfaceAt(i / 120 * Math.PI * 2, p, 0), 1400, 800); if (s.front) { minX = Math.min(minX, s.x); maxX = Math.max(maxX, s.x); } }
  assert.ok(maxX - minX > 1400 * 0.6, `the strip spans ${(maxX - minX).toFixed(0)} px of 1400`);
});

test("picking: the nearest visible node within the radius; nodes on the far side of the ribbon are not pickable", () => {
  const nodes = Array.from({ length: 12 }, (_, i) => ({ id: "n" + i }));
  const placed = placeNodes(nodes);
  const pose = cameraPose({ focusU: placed[5].u, dist: 2.2 });
  const vp = viewProjection(pose, 1200, 700);
  const target = placed[5], s = project(vp, target.pos, 1200, 700);
  const hit = pickNode(placed, vp, pose.eye, s.x + 3, s.y - 2, 1200, 700, 16);
  assert.ok(hit);
  assert.equal(pickNode(placed, vp, pose.eye, -400, -400, 1200, 700, 16), null);
  const facing = dot(target.normal, sub(pose.eye, target.pos)) > 0;
  const away = pickNode([{ ...target, normal: scalev(target.normal, -1) }], vp, pose.eye, s.x, s.y, 1200, 700, 16);
  assert.equal(away, facing ? null : away); // flipping the normal flips visibility
  assert.equal(pickNode([], vp, pose.eye, 0, 0, 1200, 700), null);
});
const scalev = (a, k) => [a[0] * k, a[1] * k, a[2] * k];

test("matrices: perspective and lookAt behave; multiplication is associative with identity", () => {
  const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const P = perspective(0.8, 1.5, 0.1, 50), V = lookAt([3, 2, 1], [0, 0, 0]);
  assert.deepEqual(mul(I, P), P); assert.deepEqual(mul(P, I), P);
  const o = project(mul(P, V), [0, 0, 0], 300, 200); close(o.x, 150); close(o.y, 100);
  assert.equal(project(mul(P, V), [30, 20, 10], 300, 200).front, false, "behind the camera");
  assert.ok(Math.abs(len(norm([3, 4, 12])) - 1) < 1e-12);
});

test("particles: deterministic, in a shell around the strip, sizes and phases in range", () => {
  const a = particles(100, 7), b = particles(100, 7), c = particles(100, 8);
  assert.deepEqual(a, b); assert.notDeepEqual(a, c);
  for (let i = 0; i < 100; i++) { const r = Math.hypot(a[i * 5], a[i * 5 + 1], a[i * 5 + 2]); assert.ok(r >= 2.5 && r <= 9.2); assert.ok(a[i * 5 + 3] > 0.5 && a[i * 5 + 4] >= 0); }
});

// ---------------- shaders and wiring (static: they cannot be compiled without a GPU)
test("shader sources are complete: matching varyings and uniforms, GLSL ES 1.00 only, balanced braces", () => {
  for (const [name, s] of Object.entries(SH)) {
    assert.equal(typeof s, "string", name);
    assert.equal((s.match(/\{/g) || []).length, (s.match(/\}/g) || []).length, name + ": braces");
    assert.equal((s.match(/\(/g) || []).length, (s.match(/\)/g) || []).length, name + ": parentheses");
    assert.ok(/void main\(\)/.test(s), name);
    assert.ok(!/#version|\bin\s+vec|\bout\s+vec|texture\(|layout\s*\(/.test(s), name + ": WebGL 2 syntax");
    assert.ok(s.trim().endsWith("}"), name);
  }
  const varyings = (s) => [...s.matchAll(/varying\s+\w+\s+(\w+);/g)].map((m) => m[1]).sort();
  assert.deepEqual(varyings(SH.STRIP_VS), varyings(SH.STRIP_FS));
  assert.deepEqual(varyings(SH.POINTS_VS), varyings(SH.POINTS_FS));
  assert.deepEqual(varyings(SH.LINES_VS), varyings(SH.LINES_FS));
  assert.match(SH.STRIP_FS, /precision (highp|mediump) float/); assert.match(SH.POINTS_FS, /precision/); assert.match(SH.LINES_FS, /precision/);
  // every uniform the JavaScript sets exists in a shader
  const js = src("dashboard-mobius3d.js");
  for (const [prog, shaders] of [["strip", SH.STRIP_VS + SH.STRIP_FS], ["pts", SH.POINTS_VS + SH.POINTS_FS], ["lns", SH.LINES_VS + SH.LINES_FS]]) {
    for (const m of js.matchAll(new RegExp(`${prog}\\.u\\.(u\\w+)`, "g"))) assert.ok(new RegExp(`uniform\\s+\\w+\\s+${m[1]};`).test(shaders), `${prog}: uniform ${m[1]} is not declared`);
    for (const m of js.matchAll(new RegExp(`${prog}\\.a\\.(a\\w+)`, "g"))) assert.ok(new RegExp(`attribute\\s+\\w+\\s+${m[1]};`).test(shaders), `${prog}: attribute ${m[1]} is not declared`);
  }
  // pow() is undefined for a negative base: every pow() base in the shaders is clamped or provably non-negative
  for (const s of [SH.STRIP_FS, SH.POINTS_FS]) for (const m of s.matchAll(/pow\(([^;]*?),\s*[\d.]+\)/g)) assert.ok(/max\(|1\.0 - ndv/.test(m[1]), "unsafe pow base: " + m[1]);
  assert.match(SH.STRIP_FS, /uFocusU/); // the travelling light follows the timeline position
});

test("the 3D ribbon is the main Strip: lazy import, automatic fallback to the flat Strip, a Flat view toggle, the timeline controls stay", () => {
  const js = src("dashboard.js"), html = src("dashboard.html"), mod = src("dashboard-mobius3d.js");
  assert.match(js, /import\("\.\/dashboard-mobius3d\.js"\)/);
  assert.ok(!/^import .*dashboard-mobius3d/m.test(js), "no static import: a failure cannot stop the dashboard");
  assert.match(js, /function mobiusFailed\(e\)[\s\S]*state\.glOK = false[\s\S]*applyStripMode\(\)/);   // any failure: flat Strip takes over
  assert.match(js, /\.catch\(mobiusFailed\)/); assert.match(js, /onFail: mobiusFailed/);
  assert.match(js, /\$\("flatToggle"\)\.addEventListener\("click"/); assert.match(html, /id="flatToggle"/);
  assert.ok(!/id="viewMobius"|id="mobiusView"/.test(html), "the 3D ribbon is inside the Strip, not a separate view");
  assert.match(html, /<div class="stripStage">[\s\S]*id="stripCanvas"[\s\S]*id="mobiusCanvas"[\s\S]*id="mobiusHud"/);
  assert.match(js, /scrub = initScrubber\(\{ goToIndex: \(i, instant\) => \{ const nv = navStrip\(\)/); // Oldest/Newest/timeline drive whichever Strip shows
  assert.match(js, /mobius\.zoomBy\(stepFactor\(1\)\)/); assert.match(js, /mobius\.resetView\(\)/);
  assert.match(js, /mobius\.setNodes\(strip\.getNodes\(\)\)/);   // the same pages as the flat Strip: Source, Hide my data and All time still apply
  assert.match(html, /id="mobiusCanvas" tabindex="0" hidden aria-label="3D Möbius ribbon/); assert.match(html, /id="mobiusHud" aria-hidden="true"/);
  assert.match(mod, /getContext\("webgl"/); assert.match(mod, /throw new Error\("WebGL is not available/);
  assert.match(mod, /webglcontextlost[\s\S]{0,120}fail\(/); assert.match(mod, /isEffects\(\) && !reduce\(\)/);
  assert.match(mod, /document\.hidden/); assert.match(mod, /if \(e\.ctrlKey\) \{ api\.zoomAt\(wheelFactor/);
  assert.match(mod, /wheelSteps\(amount\)/); assert.match(mod, /stepMotion\(m, dt, nodes\.length, reduce\(\)\)/);
  assert.ok(!/innerHTML|insertAdjacentHTML|\.fetch\(|XMLHttpRequest/.test(mod), "no HTML injection and no network in the 3D module");
  assert.ok(!/console\.(log|warn|error)/.test(mod));
  assert.match(mod, /Enter: \(\) => onSelect/); assert.match(mod, /ArrowRight/);       // keyboard
});

test("fallback decision: 3D by default; flat when the user chose it, when WebGL failed, or when there is no flat strip", () => {
  assert.equal(wantsThreeD({ view: "strip", flat: false, glOK: null, hasStrip: true }), true);   // not tried yet: try 3D
  assert.equal(wantsThreeD({ view: "strip", flat: false, glOK: true, hasStrip: true }), true);
  assert.equal(wantsThreeD({ view: "strip", flat: false, glOK: false, hasStrip: true }), false);  // WebGL, a shader or the context failed
  assert.equal(wantsThreeD({ view: "strip", flat: true, glOK: true, hasStrip: true }), false);    // the user's Flat view toggle
  assert.equal(wantsThreeD({ view: "tree", flat: false, glOK: true, hasStrip: true }), false);
  assert.equal(wantsThreeD({ view: "list", flat: false, glOK: true, hasStrip: true }), false);
  assert.equal(wantsThreeD({ view: "strip", flat: false, glOK: null, hasStrip: false }), false);
});

test("mock: no WebGL context, a shader that fails to compile, and a lost context all end in onFail / an error (so the flat Strip is used)", async () => {
  globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
  const { initMobius3d } = await import("../dashboard-mobius3d.js");
  const base = { hud: { getContext: () => ({}) }, getTheme: () => "dark", isEffects: () => true, getMarks: () => ({}), onSelect() {}, onOpen() {}, onFail() { throw new Error("must not be called here"); } };
  // 1. getContext returns null: initMobius3d throws, and dashboard.js catches it with .catch(mobiusFailed)
  assert.throws(() => initMobius3d({ ...base, canvas: { getContext: () => null } }), /WebGL is not available/);
  // 2. a shader that does not compile
  const gl = { createShader: () => ({}), createProgram: () => ({}), attachShader() {}, shaderSource() {}, compileShader() {}, getShaderParameter: () => false, getShaderInfoLog: () => "boom: bad shader", VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, COMPILE_STATUS: 3 };
  assert.throws(() => initMobius3d({ ...base, canvas: { getContext: () => gl } }), /strip shader: boom: bad shader/);
  // 3. a lost context calls onFail through the registered listener
  const listeners = {};
  const ok = new Proxy({}, { get: (t, k) => (k === "getShaderParameter" || k === "getProgramParameter" ? (p) => (p === 35721 || p === 35718 ? 0 : true) : k === "COMPILE_STATUS" ? 35713 : k === "LINK_STATUS" ? 35714 : k === "ACTIVE_UNIFORMS" ? 35718 : k === "ACTIVE_ATTRIBUTES" ? 35721 : typeof k === "string" && /^[A-Z_0-9]+$/.test(k) ? 1 : () => ({})) });
  let failed = null;
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  globalThis.document = { hidden: false, addEventListener() {}, documentElement: {} }; globalThis.window = { devicePixelRatio: 1 }; globalThis.getComputedStyle = () => ({ getPropertyValue: () => "" });
  const canvas = { getContext: () => ok, getBoundingClientRect: () => ({ width: 800, height: 500, left: 0, top: 0 }), addEventListener: (n, f) => { listeners[n] = f; }, style: {} };
  initMobius3d({ ...base, canvas, hud: { getContext: () => ({ setTransform() {} }) }, onFail: (e) => { failed = e; } });
  assert.ok(listeners.webglcontextlost, "listens for a lost context");
  listeners.webglcontextlost({ preventDefault() {} });
  assert.match(String(failed && failed.message), /context was lost/);
});

// ---------------- zoom: towards the cursor, limits, percentage, levels of detail
test("zoom towards the cursor: the point under the cursor stays under the cursor (in, out, edges, with and without the card lens shift)", () => {
  const W_ = 1400, H_ = 800;
  let worst = 0, naive = 0, cases = 0;
  for (const fu of [1.0, 2.0, 3.2, 4.5]) for (const shift of [0, 0.34]) for (const [nx, ny] of [[0, 0], [0.5, 0.3], [-0.6, -0.2], [0.6, 0.4], [-0.7, 0.5]]) for (const d0 of [1.2, 2.2, 3, 4.5]) for (const f of [1.25, 0.8, 1.8]) {
    const d1 = zoomDist(d0, f); if (d1 === d0) continue;
    const mk = (dd, pp) => cameraPose({ focusU: fu, dist: dd, pan: pp });
    const pose0 = mk(d0, [0, 0, 0]), vp0 = viewProjection(pose0, W_, H_, shift);
    const P = pointUnderCursor(pose0, nx, ny, W_ / H_, shift), at = project(vp0, P, W_, H_);
    const pan = anchorPan({ mkPose: mk, P, at, w: W_, h: H_, shiftY: shift, dist: d1 });
    const s1 = project(viewProjection(mk(d1, pan), W_, H_, shift), P, W_, H_);
    if (!s1.front) continue;
    worst = Math.max(worst, Math.hypot(s1.x - at.x, s1.y - at.y));
    const s2 = project(viewProjection(mk(d1, [0, 0, 0]), W_, H_, shift), P, W_, H_); if (s2.front) naive = Math.max(naive, Math.hypot(s2.x - at.x, s2.y - at.y));
    cases++;
  }
  assert.ok(cases > 300);
  assert.ok(worst < 0.5, `the cursor point drifts ${worst.toFixed(3)} px`);
  assert.ok(naive > 50 * Math.max(worst, 0.1), "without the pan the view would drift far away from the cursor");
  // the cursor at the centre needs no sideways pan beyond the follow compensation, and a zero zoom changes nothing
  const mk = (dd, pp) => cameraPose({ focusU: 2, dist: dd, pan: pp });
  const pose = mk(2.2, [0, 0, 0]), P0 = pointUnderCursor(pose, 0, 0, 1.75, 0);
  assert.ok(len(sub(P0, pose.target)) < 1e-9);
  assert.deepEqual(anchorPan({ mkPose: mk, P: P0, at: project(viewProjection(pose, 1400, 800, 0), P0, 1400, 800), w: 1400, h: 800, dist: 2.2 }).map((v) => Math.round(v * 1e9)), [0, 0, 0]);
});

test("zoom limits and percentage: 100% is the original view; closer is more; further is less; always inside the limits", () => {
  assert.equal(zoomPercent(DIST_DEFAULT), 100);
  assert.ok(zoomPercent(DIST_MIN) > 200 && zoomPercent(DIST_MAX) < 40 && zoomPercent(DIST_MAX) >= 20);
  assert.ok(zoomPercent(1.5) > zoomPercent(2.2) && zoomPercent(2.2) > zoomPercent(4));
  // repeated zooming never leaves [DIST_MIN, DIST_MAX]
  let d = DIST_DEFAULT; for (let i = 0; i < 80; i++) d = zoomDist(d, 1.3); assert.equal(d, DIST_MIN);
  for (let i = 0; i < 80; i++) d = zoomDist(d, 0.7); assert.equal(d, DIST_MAX);
  assert.equal(zoomPercent(NaN), 100); assert.equal(zoomPercent(1e9), zoomPercent(DIST_MAX));
});

test("zoomed far out the strip is centred again; the pan is bounded", () => {
  assert.deepEqual(fadePan([1, 1, 1], DIST_MAX), [0, 0, 0]);
  const near = fadePan([0.5, 0.2, 0.1], 2); assert.deepEqual(near, [0.5, 0.2, 0.1]);
  assert.ok(len(fadePan([9, 9, 9], 2)) <= 2 + 1e-9);
  assert.ok(len(fadePan([1, 0, 0], 4.5)) < 1);
  assert.deepEqual(fadePan([NaN, 1, 1], 2).map((v) => Number.isFinite(v)), [true, true, true]);
});

test("levels of detail: far = the whole ring without cards, mid = cards, near = larger cards with a preview line", () => {
  assert.equal(detailFor(DIST_MAX).level, "far"); assert.equal(detailFor(DIST_MAX).cards, false);
  assert.equal(detailFor(DIST_DEFAULT).level, "mid"); assert.equal(detailFor(DIST_DEFAULT).cards, true); assert.equal(detailFor(DIST_DEFAULT).snippet, false);
  const near = detailFor(DIST_MIN); assert.equal(near.level, "near"); assert.ok(near.snippet && near.scale > 1);
  const order = [DIST_MAX, 6, 5.5, 5, 3, 2.2, 1.8, 1.5, DIST_MIN].map((d) => detailFor(d).level);
  assert.deepEqual(order, ["far", "far", "far", "mid", "mid", "mid", "mid", "near", "near"]);
});

test("zoom wiring: Ctrl+wheel / pinch towards the cursor, +/- , double-click, Reset, percentage, no selection right after a zoom, no page scroll", () => {
  const mod = src("dashboard-mobius3d.js"), js = src("dashboard.js"), html = src("dashboard.html"), css = src("dashboard.css");
  assert.match(mod, /api\.zoomAt\(wheelFactor\(e\.deltaY, e\.deltaMode, true\), e\.clientX, e\.clientY\)/);
  assert.match(mod, /api\.zoomAt\(d \/ pinch0, \(a\.x \+ b\.x\) \/ 2, \(a\.y \+ b\.y\) \/ 2\)/);                  // pinch zooms at the midpoint of the fingers
  assert.match(mod, /else api\.zoomAt\(1\.8, e\.clientX, e\.clientY\)/); assert.match(mod, /distTarget <= DIST_MIN \+ 0\.02\) api\.resetView\(\)/);
  assert.match(mod, /performance\.now\(\) - zoomStamp > 280/);                                                              // a zoom never selects a card
  assert.match(mod, /e\.preventDefault\(\);\s*if \(e\.ctrlKey\)/);                                                          // the page does not scroll or zoom
  assert.match(mod, /panT = fadePan\(anchorPan\(/); assert.match(mod, /onZoomChange\(zoomPercent\(d1\)\)/);
  assert.match(mod, /pan = pan\.map\(\(v, i\) => \(reduce\(\) \? panT\[i\] : dampTo\(v, panT\[i\], dt, 9\)\)\)/);   // eased, not sudden
  assert.match(mod, /resetView\(\) \{ distTarget = DIST_DEFAULT; panT = \[0, 0, 0\]; yawT = 0; pitchT = 0;/);               // reset restores the original camera
  assert.match(html, /id="zoomHud"[\s\S]*id="zmOut"[\s\S]*id="zmPct"[\s\S]*id="zmIn"[\s\S]*id="zmReset"/);
  assert.match(js, /updateZoomHud\(\)/); assert.match(js, /\$\("zmReset"\)\.addEventListener/);
  assert.match(js, /mobius\.getZoomPercent\(\) : strip \? strip\.getZoomPercent\(\) : 100/);                   // the flat Strip shows a percentage too
  assert.match(css, /\.zoomHud \{ position: absolute/); assert.match(css, /#mobiusCanvas \{ touch-action: none;/);
});
