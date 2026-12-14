// Strip view: one 2D canvas, fake 3D. Maths lives in lib/ (mobius, layout, motion, input, slots).
// The ribbon follows a continuous phase: scroll, swipe or drag adds velocity, it coasts and
// snaps to the nearest node, and the ribbon slides and turns past a fixed anchor.
// The render loop runs only while something moves; the only idle redraws are the optional
// ambient particles (<= 15 fps, visible and focused tab only, never under reduced motion).
import {
  makeCamera, buildQuads, sortBackToFront, depthFade,
  clamp, stripNodes, sparkles, stars, TAU, STRIP_MAX_NODES,
  makeParticles, stepParticles, makeSlowDetector, rng,
} from "./lib/mobius.js";
import { ribbonPoint, nodeU, modeView, normalizeLayout, focusU, renderWindow, fitShape, cameraFor, RIBBON_HALF_DEFAULT, LINE_LEN } from "./lib/layout.js";
import {
  makeMotion, addVelocity, setVelocity, easeTo, stepNodes, stepMotion, isMotionIdle, relax,
  shouldJump, jumpPlan, jumpAt, arcControl, arcPoint, introPlan, introAt,
} from "./lib/motion.js";
import { assignSlots, planSlots, clampLines, dateTickIndices } from "./lib/slots.js";
import { watermarkPlan } from "./lib/watermark.js";
import { emberAt, driftOffset } from "./lib/embers.js";
import { tileSpec } from "./lib/tile.js";
import { hoverTarget } from "./lib/hover.js";
import { buildFlow, flowGeometry, flowFit, focusWorld, laneStep, branchInfo, drawnBranches, geometryPoints } from "./lib/flow.js";
import { composeOpen, isOpenMode, LEADER_MAX } from "./lib/compose.js";
import { endFade, taperScale, sideFade, bleedU, pulseWeight, edgeThickness } from "./lib/ribbon.js";
import { windowAround } from "./lib/span.js";
import { zoomCamera, zoomPoint, zoomAbout, clampTranslation, percentOf, ZV_MAX } from "./lib/zoomcam.js";
import { normalizePointer, dampTo, tiltFor, parallax, dollyFor } from "./lib/pointer.js";
import { orbitFor, manualOrbit, bobFor, shadowFor, bezierPoint, trailPhase, trailPoints, scalePointer, TOUCH_GAIN } from "./lib/camera3d.js";
import { stripZoomBy, stripCount, STRIP_ZOOM_MAX, wheelFactor } from "./lib/zoom.js";
import { forkIndexes, hookStrength } from "./lib/hooks.js";
import { wheelAmount, wheelSteps, dragView, releaseVelocity } from "./lib/input.js";

const R = 1, SEGMENTS = 360, DIST = 4.2;
const STRAND_OFFSETS = [0.14, 0.3, 0.46, 0.62, 0.78, 0.9];
const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, "DejaVu Sans Mono", monospace';
const MAX_BITMAPS = 8;
const SPARKLES = sparkles(36, 7);
const STARS = stars(170, 11);
const FX_INTERVAL_MS = 66; // ~15 fps for ambient particles
let ACCENT = "#ff9f2e"; // amber, overwritten each frame from the --amber CSS variable
const reduce = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

export function initStrip({ canvas, getShot, getTheme, getMarks, onSelect, onOpen, onFail, onZoom = () => {}, effects: effectsOn = true, layout: layoutIn = "loop", onTravel = () => {}, onHover = () => {}, onBranch = () => {} }) {
  let ctx = null;
  try { ctx = canvas.getContext("2d"); } catch { ctx = null; }
  if (!ctx) return null;
  let W_HALF = RIBBON_HALF_DEFAULT; // ribbon half-width: chosen each frame so the ribbon is ~9% of the canvas height
  const mainCtx = ctx;       // `ctx` is swapped to the ribbon layer while the ribbon is drawn
  let layer = null;          // offscreen ribbon layer: lets the ribbon fade out softly at the edges

  let nodes = [];            // newest 60, oldest first
  let index = new Map();
  let total = 0;
  let m = makeMotion(0);     // phase: pos (float node index), vel (nodes/s), snap
  let mode = normalizeLayout(layoutIn);
  let yawOff = 0, pitchOff = 0; // tilt added by dragging; eases back to 0
  let zv = { z: 1, tx: 0, ty: 0 }, zvT = { z: 1, tx: 0, ty: 0 }, zoomStamp = -1e9; // cursor zoom: current (eased) and target; a click right after a zoom is not a selection
  let dolly = 1; // camera scale while travelling fast (1 = rest); eases back when you stop
  let ptr = { x: 0, y: 0 }, ptrTarget = { x: 0, y: 0 }; // pointer position (-1..1), damped: the ribbon leans and the backdrop shifts a little
  let jump = null, intro = null;
  let lastReported = NaN;
  let W = 0, H = 0, dpr = 1;
  let raf = 0, loopRaf = 0, lastT = 0, failed = false;
  let cards = [];            // last frame, for hit testing
  let dotHits = [];
  let hoverId = null;
  let flow = null, geom = null, geomFit = null; // Flow layout data (rebuilt when the nodes change)
  let lastBranchKey = "";
  let compCache = null, geomVersion = 0;  // composition of the open layouts (recomputed only when the size, mode or data changes)
  let focusCard = null;      // the centre card of the last frame (for the keyboard preview)
  let kbHover = false;       // canvas has keyboard focus: keep the preview on the focus card
  let effects = !!effectsOn;
  let particles = makeParticles(80, 23);
  let fxTimer = 0, lastFx = 0;
  const slow = makeSlowDetector(30, 30);
  let zoom = 1, lastAll = [], lastTotal = 0, lastAnchor = null; // zoom 1 = the usual 60 pages; zooming out shows more of the ribbon
  let api = null; // the object returned below (the wheel handler uses it)
  let calm = 0; // consecutive fast frames while in lite mode
  let lite = false; // slow drawing lowers the cost (fewer particles and segments); it never changes the user's Effects setting
  const timing = { n: 0, sum: 0, max: 0, all: 0 };
  const TIMING_LOG = (() => { try { return localStorage.getItem("ttw.timing") === "1"; } catch { return false; } })();
  const bitmaps = new Map();
  const loading = new Set();

  function fail(e) {
    if (failed) return;
    failed = true;
    console.warn("Strip view failed", e);
    onFail && onFail(e);
  }

  function resize() {
    const r = canvas.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    W = r.width; H = r.height;
    const pw = Math.round(W * dpr), ph = Math.round(H * dpr);
    if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
    return true;
  }

  // Background: base, glow behind the ribbon, faint grid and grain, amber filament curves and a
  // vignette, drawn ONCE per size/theme into an offscreen canvas (a bit larger than the view).
  // Only that finished layer is shifted (slow drift + parallax), so it costs one drawImage.
  const BD_M = 1.14;
  let bd = null;
  function buildBackdrop(dark, col) {
    const bw = Math.ceil(W * BD_M), bh = Math.ceil(H * BD_M);
    const c = document.createElement("canvas"); c.width = bw; c.height = bh;
    const g = c.getContext("2d");
    const r = rng(41);
    const base = g.createLinearGradient(0, 0, 0, bh);
    if (dark) { base.addColorStop(0, "#0a0604"); base.addColorStop(1, "#170b06"); } else { base.addColorStop(0, "#f8f1e6"); base.addColorStop(1, "#efe2cf"); }
    g.fillStyle = base; g.fillRect(0, 0, bw, bh);
    const blob = (fx, fy, fr, rgba) => { // soft glow, strongest behind the ribbon
      const rad = fr * Math.max(bw, bh), gr = g.createRadialGradient(fx * bw, fy * bh, 0, fx * bw, fy * bh, rad);
      gr.addColorStop(0, rgba); gr.addColorStop(1, "rgba(0,0,0,0)"); g.fillStyle = gr; g.fillRect(0, 0, bw, bh);
    };
    if (dark) { blob(0.5, 0.45, 0.62, "rgba(84,64,220,0.30)"); blob(0.28, 0.4, 0.4, "rgba(40,90,230,0.20)"); blob(0.74, 0.62, 0.45, "rgba(255,130,40,0.13)"); blob(0.5, 0.95, 0.5, "rgba(255,110,30,0.10)"); }
    else { blob(0.5, 0.45, 0.62, "rgba(139,92,246,0.16)"); blob(0.75, 0.6, 0.45, "rgba(255,150,60,0.16)"); blob(0.25, 0.4, 0.4, "rgba(80,120,255,0.10)"); }
    g.strokeStyle = dark ? "rgba(255,170,90,0.035)" : "rgba(120,80,40,0.06)"; g.lineWidth = 1; // faint grid
    g.beginPath();
    for (let x = 0; x < bw; x += 48) { g.moveTo(x + 0.5, 0); g.lineTo(x + 0.5, bh); }
    for (let y = 0; y < bh; y += 48) { g.moveTo(0, y + 0.5); g.lineTo(bw, y + 0.5); }
    g.stroke();
    for (let i = 0; i < 1600; i++) { // grain
      g.fillStyle = dark ? `rgba(255,${190 + (r() * 50 | 0)},140,${0.02 + r() * 0.05})` : `rgba(90,60,30,${0.02 + r() * 0.04})`;
      g.fillRect(r() * bw, r() * bh, 1, 1);
    }
    g.lineCap = "round"; // thin amber filament curves
    for (let i = 0; i < 16; i++) {
      const x0 = r() * bw, y0 = r() * bh;
      g.strokeStyle = dark ? `rgba(255,150,50,${0.07 + r() * 0.14})` : `rgba(210,120,30,${0.06 + r() * 0.08})`; g.lineWidth = 0.6 + r() * 0.8;
      g.beginPath(); g.moveTo(x0, y0);
      g.bezierCurveTo(x0 + (r() - 0.3) * bw * 0.4, y0 + (r() - 0.5) * bh * 0.5, x0 + (r() - 0.2) * bw * 0.5, y0 + (r() - 0.5) * bh * 0.5, x0 + (r() - 0.1) * bw * 0.6, y0 + (r() - 0.5) * bh * 0.7);
      g.stroke();
    }
    const vg = g.createRadialGradient(bw / 2, bh / 2, Math.min(bw, bh) * 0.35, bw / 2, bh / 2, Math.max(bw, bh) * 0.75); // vignette
    vg.addColorStop(0, "rgba(0,0,0,0)"); vg.addColorStop(1, dark ? "rgba(0,0,0,0.7)" : "rgba(110,70,30,0.22)");
    g.fillStyle = vg; g.fillRect(0, 0, bw, bh);
    bd = { c, key: `${W}x${H}|${dark ? "d" : "l"}|${col.amber}|${col.violet}` };
  }
  function drawBackdrop(dark, col, tSec) {
    const key = `${W}x${H}|${dark ? "d" : "l"}|${col.amber}|${col.violet}`;
    if (!bd || bd.key !== key) buildBackdrop(dark, col);
    const mx = (W * (BD_M - 1)) / 2, my = (H * (BD_M - 1)) / 2;
    const frac = nodes.length > 1 ? m.pos / (nodes.length - 1) : 0.5;
    const dr = effects ? driftOffset(tSec) : { x: 0, y: 0 };
    const par = effects && !reduce() ? parallax(ptr, 1, 14) : { x: 0, y: 0 }; // the backdrop moves a little against the pointer
    const px = -yawOff * 40 - (frac - 0.5) * 50 + dr.x + par.x, py = -pitchOff * 40 + dr.y + par.y;
    ctx.globalAlpha = 1;
    ctx.drawImage(bd.c, -mx + clamp(px, -mx, mx), -my + clamp(py, -my, my));
  }
  function drawEmbers(dark, col, tSec) { // floating embers: recoloured particles, screen space, behind the ribbon
    ctx.save();
    particles.forEach((p, i) => {
      if (lite && i % 2) return; // cheaper: half the embers
      const e = emberAt(p, tSec, W, H, i);
      ctx.globalAlpha = e.a * (dark ? 0.9 : 0.55);
      ctx.fillStyle = e.warm ? col.amber : col.violet;
      ctx.beginPath(); ctx.arc(e.x, e.y, e.r, 0, TAU); ctx.fill();
      if (e.r > 1.5 && dark) { ctx.globalAlpha = e.a * 0.18; ctx.beginPath(); ctx.arc(e.x, e.y, e.r * 3, 0, TAU); ctx.fill(); }
    });
    ctx.restore();
  }

  function schedule() {
    if (raf || document.hidden) return;
    raf = requestAnimationFrame(() => { raf = 0; safeDraw(); });
  }
  function safeDraw() {
    const t0 = performance.now();
    try { draw(); } catch (e) { fail(e); return; }
    const ms = performance.now() - t0;
    timing.n++; timing.all++; timing.sum += ms; if (ms > timing.max) timing.max = ms;
    if (TIMING_LOG && timing.n >= 60) { // dev-only: enable with localStorage.setItem("ttw.timing","1")
      console.log(`[strip] avg draw ${(timing.sum / timing.n).toFixed(2)} ms over ${timing.n} frames (max ${timing.max.toFixed(1)} ms)`);
      timing.n = 0; timing.sum = 0; timing.max = 0;
    }
    if (!lite && slow.push(ms)) { lite = true; slow.reset(); calm = 0; schedule(); } // 30 slow frames in a row: draw a cheaper version
    else if (lite) { calm = ms < 12 ? calm + 1 : 0; if (calm >= 600) { lite = false; calm = 0; } } // a long calm stretch brings the full look back
  }

  // ambient particles: own throttled timer, not a rAF loop
  const fxActive = () => effects && !reduce() && !document.hidden && document.hasFocus() && !failed && canvas.getBoundingClientRect().width > 0;
  function fxStop() { if (fxTimer) { clearTimeout(fxTimer); fxTimer = 0; } }
  function fxStart() { if (fxTimer || !fxActive()) return; lastFx = performance.now(); fxTimer = setTimeout(fxLoop, FX_INTERVAL_MS); }
  function fxLoop() {
    fxTimer = 0;
    if (!fxActive()) return;
    const now = performance.now();
    particles = stepParticles(particles, (now - lastFx) / 1000);
    lastFx = now;
    safeDraw();
    if (effects) fxTimer = setTimeout(fxLoop, FX_INTERVAL_MS);
  }

  // ---- render loop: runs only while something moves, then stops by itself ----
  const nodeCount = () => nodes.length;
  function interrupt() { // any input ends the intro / a running jump (landing on its target)
    if (intro) { m = makeMotion(Math.max(0, nodeCount() - 1)); intro = null; }
    if (jump) { m = makeMotion(jump.plan.to); jump = null; }
  }
  function advance(now, dt) {
    const n = nodeCount();
    if (intro) {
      const r = introAt(intro.plan, now);
      m = { pos: r.pos, vel: 0, snap: null };
      if (r.done) { intro = null; m = makeMotion(Math.max(0, n - 1)); }
    } else if (jump) {
      const j = jumpAt(jump.plan, now);
      m = { pos: j.pos, vel: 0, snap: null };
      if (j.done) { m = makeMotion(jump.plan.to); jump = null; }
    } else {
      m = stepMotion(m, dt, n, reduce());
    }
    if (!drag) { yawOff = relax(yawOff, dt); pitchOff = relax(pitchOff, dt); }
    ptr = { x: dampTo(ptr.x, ptrTarget.x, dt), y: dampTo(ptr.y, ptrTarget.y, dt) };
    zv = reduce() ? { ...zvT } : { z: dampTo(zv.z, zvT.z, dt, 9), tx: dampTo(zv.tx, zvT.tx, dt, 9), ty: dampTo(zv.ty, zvT.ty, dt, 9) }; // eased, not sudden
    dolly = dampTo(dolly, effects && !reduce() && !drag ? dollyFor(m.vel) : 1, dt, 3.5);
  }
  const isIdle = () => !jump && !intro && isMotionIdle(m) && (drag || (yawOff === 0 && pitchOff === 0)) && ptr.x === ptrTarget.x && ptr.y === ptrTarget.y && zv.z === zvT.z && zv.tx === zvT.tx && zv.ty === zvT.ty && dolly === 1;
  function wake() {
    if (loopRaf || document.hidden || failed) return;
    lastT = performance.now();
    loopRaf = requestAnimationFrame(frame);
  }
  function frame() {
    loopRaf = 0;
    const now = performance.now(), dt = (now - lastT) / 1000;
    lastT = now;
    advance(now, dt);
    safeDraw();
    if (!isIdle() && !document.hidden) loopRaf = requestAnimationFrame(frame);
    else if (kbHover && focusCard) onHover({ id: focusCard.id, rect: focusCard.rect, kind: "card", keyboard: true });
  }
  const goto = (i, instant = false) => { // the one way to move to a node
    const n = nodeCount();
    if (!n) return;
    const to = clamp(Math.round(i), 0, n - 1);
    interrupt();
    if (instant || reduce()) { m = makeMotion(to); schedule(); return; }
    if (shouldJump(m.pos, to, false)) { jump = { plan: jumpPlan(m.pos, to, performance.now()), arc: null }; m = { pos: m.pos, vel: 0, snap: null }; }
    else m = easeTo(m, to);
    wake();
  };

  const css = (cs, n) => cs.getPropertyValue(n).trim() || "#888";

  function draw() {
    if (document.hidden || failed) return;
    if (!resize()) return;
    if (zvT.z > 1) { zvT = { z: zvT.z, ...clampTranslation(zvT.tx, zvT.ty, zvT.z, W, H) }; zv = { z: zv.z, ...clampTranslation(zv.tx, zv.ty, zv.z, W, H) }; } // the picture still covers the canvas after a resize
    const dark = getTheme() === "dark";
    const cs = getComputedStyle(document.documentElement);
    const col = { card: css(cs, "--card"), border: css(cs, "--card-border"), ink: css(cs, "--ink"), dim: css(cs, "--ink-dim"),
      accent: css(cs, "--accent"), teal: css(cs, "--teal"), thread: css(cs, "--thread"), ph: css(cs, "--placeholder"),
      amber: css(cs, "--amber"), violet: css(cs, "--violet") };
    ACCENT = col.amber;
    const tSec = performance.now() / 1000;
    if (!layer || layer.c.width !== canvas.width || layer.c.height !== canvas.height) {
      const lc = document.createElement("canvas"); lc.width = canvas.width; lc.height = canvas.height;
      layer = { c: lc, g: lc.getContext("2d") };
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    // the card row takes the bottom of the canvas; the ribbon is fitted into the area above it
    const nN = nodes.length;
    const uf = focusU(m.pos, nN);
    const fIdx = clamp(Math.round(m.pos), 0, Math.max(0, nN - 1));
    const flowOn = mode === "flow" && !!geom && !!flow && flow.branches.length > 0 && geom.n === nN; // no branches: Flow is exactly Line
    if (flowOn && !geomFit) geomFit = flowFit(geom, DIST);
    const focusRibbon = flowOn ? geom.nodes[fIdx].ribbon : -2;
    let win = flowOn ? { u0: geom.trunk.u0, len: Math.max(0.05, geom.trunk.u1 - geom.trunk.u0) } : renderWindow(mode, uf);
    // Line / Arc / Flow: the shape and the card row are one block, centred, the row a fixed gap below the shape.
    // Loop keeps the fixed bottom row.
    const open = isOpenMode(mode);
    const ckey = `${mode}|${W}|${H}|${flowOn ? geomVersion : "-"}`;
    if (open && (!compCache || compCache.key !== ckey)) {
      compCache = { key: ckey, v: composeOpen({ mode, W, H, dist: DIST, shape: flowOn ? { centre: geomFit.centre, extents: geomFit.ext, points: (w) => geometryPoints(geom, w, 72) } : null }) };
    }
    const comp = open ? compCache.v : null;
    const plan = comp ? comp.plan : planSlots(W, H);
    const RH = comp ? H - plan.hint : Math.max(120, plan.rowTop - 8); // area the ribbon may use (edges fade out inside it)
    const fit = comp ? comp.fit : fitShape(mode, W, H, RH, DIST, null); // scale from the shape's projected bounds: never zooms while you travel
    W_HALF = fit.w * 0.78; // a slimmer glass ribbon, like the 3D view
    const bleed = mode === "flow" || mode === "line"; // Flow: one continuous ribbon that runs past both canvas edges (no end caps, no fade-out ends)
    if (bleed) { const e = bleedU(W, fit.focal / DIST, LINE_LEN); win = { u0: win.u0 - e, len: win.len + 2 * e }; }
    const tilt = effects && !reduce() ? tiltFor(ptr) : { yaw: 0, pitch: 0 }; // the ribbon leans towards the pointer
    const orb = effects && !reduce() ? orbitFor(nodes.length > 1 ? m.pos / (nodes.length - 1) : 0.5) : { yaw: 0, pitch: 0 }; // the camera swings round the ribbon as you travel through time
    const view = cameraFor({ mode, uf, W, RH, focal: fit.focal * dolly, yawOff: yawOff + tilt.yaw + orb.yaw, pitchOff: pitchOff + tilt.pitch + orb.pitch, dist: DIST, R, centre: flowOn ? geomFit.centre : null, focusWorld: flowOn ? focusWorld(geom, m.pos) : null, cy: comp ? comp.cy : null, lockY: !!comp }); // pans sideways by at most 15%
    const cam = zoomCamera(view.cam, zv.z, zv.tx, zv.ty); // every projected point goes through the zoom: ribbon, dots, hit areas
    const fz = zoomPoint(view.focus.x, view.focus.y, zv.z, zv.tx, zv.ty);
    const ax = fz.x, ay = fz.y; // where the focus point is on screen
    const ribbons = [];
    const addRibbon = (id, pointFn, u0, len, segs, closed, dim, taper = false, noFade = false) => {
      const pf = taper ? (u, s2) => pointFn(u, s2 * taperScale(u)) : pointFn; // a branch's free end narrows to a point
      const qs = buildQuads(segs, R, W_HALF, cam, pf, closed);
      const fqr = id === focusRibbon ? clamp(Math.round(((uf - u0) / len) * segs), 0, segs - 1) : -1e9; // quad at the focus
      for (const q of qs) { q.t = (u0 + ((q.i + 0.5) / segs) * len) * TAU; q.dim = dim; q.fqr = fqr; q.ef = closed || noFade ? 1 : endFade((q.i + 0.5) / segs); } // colour travels with the ribbon; open ribbons fade out at both ends
      const r = { id, quads: qs, u0, len, segs };
      ribbons.push(r);
      return r;
    };
    let stubs = [];
    let main;
    if (flowOn) {
      main = addRibbon(-1, (u, s2) => geom.trunk.point(win.u0 + u * win.len, s2), win.u0, win.len, clamp(Math.round(SEGMENTS * win.len * (lite ? 0.5 : 1)), 60, SEGMENTS * 4), false, 1, false, bleed);
      const drawn = drawnBranches(flow, fIdx);
      for (const rb of geom.ribbons) {
        if (drawn.has(rb.id)) addRibbon(rb.id, (u, s2) => rb.point(rb.u0 + u * (rb.u1 - rb.u0), s2), rb.u0, rb.u1 - rb.u0, clamp(Math.round(SEGMENTS * (rb.u1 - rb.u0)), 24, 200), false, rb.id === focusRibbon ? 1 : 0.62, true);
        else stubs.push(rb);
      }
    } else {
      main = addRibbon(-2, (u, s2) => ribbonPoint(mode, win.u0 + u * win.len, s2, R), win.u0, win.len, bleed ? clamp(Math.round(SEGMENTS * win.len * (lite ? 0.5 : 1)), 60, SEGMENTS * 4) : Math.round(SEGMENTS * (lite ? 0.5 : 1)), mode === "loop", 1, false, bleed);
    }
    const strands = effects && !reduce() && !lite; // strand texture: off when Effects is off or motion is reduced
    const quads = main.quads;
    const SEG_MAIN = main.segs;
    const fq = clamp(Math.round(((uf - win.u0) / win.len) * SEG_MAIN), 0, SEG_MAIN - 1); // main quad nearest the focus (watermark)
    const pointOn = (uw, s2) => (flowOn ? geom.trunk.point(uw, s2) : ribbonPoint(mode, uw, s2, R));

    drawBackdrop(dark, col, tSec);
    if (effects) drawEmbers(dark, col, tSec);
    ctx = layer.g; // the ribbon is drawn on its own layer so its edges can fade out softly
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
    ctx.lineJoin = "round"; ctx.lineCap = "round";
    const edgeLines = () => { // the two long edges of every ribbon as continuous polylines
      for (const r of ribbons) for (const side of [0, 1]) {
        const qs = r.quads;
        ctx.beginPath();
        qs.forEach((q, k) => { const p = side ? q.pts[3] : q.pts[0]; k ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y); });
        const last = qs[qs.length - 1].pts[side ? 2 : 1];
        ctx.lineTo(last.x, last.y);
        ctx.stroke();
      }
    };
    if (dark && effects) { // soft glow: a few translucent wide strokes, no shadowBlur
      for (const [lw, a] of [[22, 0.03], [12, 0.05], [6, 0.08]]) { ctx.lineWidth = lw; ctx.strokeStyle = `rgba(124,110,255,${a})`; edgeLines(); }
    } else if (!dark) { // light: one offset shadow of the whole ribbon, no glow
      ctx.fillStyle = "rgba(40,30,100,0.12)";
      ctx.save(); ctx.translate(5, 12); ctx.beginPath();
      for (const r of ribbons) for (const q of r.quads) { q.pts.forEach((p, k) => (k ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.closePath(); }
      ctx.fill(); ctx.restore();
    }

    // merged back-to-front list: ribbon quads, sparkles, particles, threads, node dots
    const n = nodes.length;
    const pos = m.pos;
    const slotAssign = assignSlots(n, pos);
    const cardIdx = new Set(slotAssign.map((a) => a.index));
    const entries = [];
    for (const r of ribbons) for (const q of r.quads) entries.push({ kind: "q", depth: q.depth, q });
    // sparkles and particles live on the ribbon surface (fixed in ribbon coordinates), so they slide with it
    const uWorld = (t) => (mode === "loop" ? win.u0 + ((((t / TAU) - win.u0) % 1) + 1) % 1 : -0.5 + (t / TAU) * 2);
    const inWin = (uw) => uw >= win.u0 && uw <= win.u0 + win.len;
    const facingAt = (uw) => quads[clamp(Math.floor(((uw - win.u0) / win.len) * SEG_MAIN), 0, SEG_MAIN - 1)].facing;
    if (effects) {
      for (const [si, sp] of SPARKLES.entries()) {
        if (lite && si % 3) continue; // cheaper: a third of the sparkles
        const uw = uWorld(sp.t);
        if (!inWin(uw)) continue;
        const p = cam.project(pointOn(uw, sp.u * W_HALF));
        entries.push({ kind: "s", depth: p.z + 0.002, p, sp, front: facingAt(uw) });
      }
    }
    const proj = nodes.map((nd, i) => {
      if (flowOn) { // Flow: trunk nodes on the line, branch nodes on their arcs; x always follows time
        const g = geom.nodes[i], p = cam.project(g), p2 = cam.project(geom.centreAt(i, 0.004));
        return { nd, i, p, tx: p2.x - p.x, ty: p2.y - p.y, off: false };
      }
      const u = nodeU(i, n);
      const p = cam.project(ribbonPoint(mode, u, 0, R));
      const p2 = cam.project(ribbonPoint(mode, u + 0.004, 0, R));
      return { nd, i, p, tx: p2.x - p.x, ty: p2.y - p.y, off: mode !== "loop" && (u < win.u0 || u > win.u0 + win.len) };
    });
    for (const rb of stubs) { // short arc stubs: a thin glowing line (the node dots are drawn as usual)
      const pts = []; for (let k = 0; k <= 14; k++) pts.push(cam.project(rb.centre(rb.u0 + ((rb.u1 - rb.u0) * k) / 14)));
      entries.push({ kind: "u", depth: pts.reduce((a2, q) => a2 + q.z, 0) / pts.length, pts });
    }
    const byId = new Map(proj.map((x) => [x.nd.id, x]));
    for (const c of proj) {
      const par = c.nd.parentId && byId.get(c.nd.parentId);
      if (c.off) continue; // open layouts: nodes beyond the visible part of the ribbon
      if (par && par !== c && !par.off) entries.push({ kind: "t", depth: (par.p.z + c.p.z) / 2 + 0.002, a: par, b: c });
      entries.push({ kind: "d", depth: c.p.z + 0.004, c });
    }
    const marks = getMarks();
    const focusIdx = clamp(Math.round(m.pos), 0, Math.max(0, n - 1));
    // date ticks only where the day changes, at most ~6 labels, only for nodes on screen
    const onScreen = (i) => { if (proj[i].off) return false; const q = proj[i].p; return q.x > 8 && q.x < W - 8 && q.y > 8 && q.y < RH - 8; };
    const tickSet = new Set(dateTickIndices(nodes.map((x) => x.time), { max: 6, visible: onScreen }));
    const forkSet = forkIndexes(nodes);
    const focused = document.activeElement === canvas;
    const frame = [];
    const dots = [];
    const wanted = [];
    const ringColour = (id) => (marks.a === id ? col.accent : marks.b === id ? col.teal : marks.pinned === id ? col.accent : marks.found && marks.found.has(id) ? col.teal : null);

    for (const e of sortBackToFront(entries)) {
      if (e.kind === "q") {
        // glass: blue-violet body, lighter inner band, bright rim; back faces dimmer; amber rim near the focus
        const q = e.q, f = depthFade(q.depth, R, W_HALF), fr = q.facing; // fr: 0 back .. 1 front (smooth)
        const hue = 232 + 30 * (0.5 + 0.5 * Math.sin(q.t));
        const [a0, a1, b1, b0] = q.pts;
        const ef = q.ef === undefined ? 1 : q.ef; // end fade
        const grow = ef < 0.999 ? 0 : 0.12; // overlap along the ribbon hides seams; faded quads must not overlap (they are translucent)
        const ex = (p, o) => ({ x: p.x + (p.x - o.x) * grow, y: p.y + (p.y - o.y) * grow });
        const A0 = ex(a0, a1), A1 = ex(a1, a0), B1 = ex(b1, b0), B0 = ex(b0, b1);
        const mix = (lo, hi) => lo + (hi - lo) * fr;
        const dm = q.dim === undefined ? 1 : q.dim; // branch ribbons are dimmer unless the focus is on them
        const light = (dark ? mix(8 + 6 * f, 17 + 11 * f) : mix(30 + 8 * f, 40 + 12 * f)) * (0.62 + 0.38 * dm); // dark glass body
        const sat = dark ? mix(60, 78) : 84;
        ctx.globalAlpha = ef; // opaque fills (translucent only in the faded ends)
        if (effects && !lite && dark) { // thickness: a darker copy of the quad just below it shows as the ribbon's underside
          const th = edgeThickness(f, fr);
          ctx.globalAlpha = 0.85 * ef; ctx.fillStyle = `hsl(${hue} 55% ${3 + 4 * fr}%)`;
          ctx.beginPath(); ctx.moveTo(A0.x, A0.y + th); ctx.lineTo(A1.x, A1.y + th); ctx.lineTo(B1.x, B1.y + th); ctx.lineTo(B0.x, B0.y + th); ctx.closePath(); ctx.fill();
          ctx.globalAlpha = ef;
        }
        const lerp2 = (p, r, t) => [p.x + (r.x - p.x) * t, p.y + (r.y - p.y) * t];
        for (const [lo, hi, dl] of [[0, 1, 0], [0.2, 0.8, dark ? 5 : 7], [0.38, 0.62, dark ? 4 : 6]]) {
          const g = dl * (0.35 + 0.65 * fr);
          ctx.fillStyle = `hsl(${hue + (lo ? 8 : 0)} ${sat + (lo ? 8 : 0)}% ${light + g}%)`;
          ctx.beginPath();
          ctx.moveTo(...lerp2(A0, B0, lo)); ctx.lineTo(...lerp2(A1, B1, lo)); ctx.lineTo(...lerp2(A1, B1, hi)); ctx.lineTo(...lerp2(A0, B0, hi));
          ctx.closePath(); ctx.fill();
        }
        // glowing rim on both long edges (soft outer glow, then a bright thin line), cyan like the 3D ribbon
        const rimHue = 188 - 40 * (0.5 + 0.5 * Math.sin(q.t * 0.5 + 0.6)); // cyan drifting towards amber
        if (dark && effects) { ctx.globalAlpha = 0.22 * mix(0.4, 1) * f * dm * ef; ctx.strokeStyle = `hsl(${rimHue} 100% 62%)`; ctx.lineWidth = mix(3, 6); ctx.beginPath(); ctx.moveTo(a0.x, a0.y); ctx.lineTo(a1.x, a1.y); ctx.moveTo(b1.x, b1.y); ctx.lineTo(b0.x, b0.y); ctx.stroke(); }
        ctx.globalAlpha = mix(0.55, 1) * (0.55 + 0.45 * f) * (0.55 + 0.45 * dm) * ef;
        ctx.strokeStyle = `hsl(${dark ? rimHue : hue + 14} 95% ${dark ? 72 : 62}%)`; ctx.lineWidth = mix(1, 1.7);
        ctx.beginPath(); ctx.moveTo(a0.x, a0.y); ctx.lineTo(a1.x, a1.y); ctx.moveTo(b1.x, b1.y); ctx.lineTo(b0.x, b0.y); ctx.stroke();
        if (q.i % 14 === 0 && fr > 0.2) { // a rung across the ribbon every few steps: the same grid as the 3D view
          ctx.globalAlpha = 0.32 * fr * f * dm * ef; ctx.strokeStyle = "hsl(190 95% 72%)"; ctx.lineWidth = 1;
          ctx.beginPath(); ctx.moveTo(a0.x, a0.y); ctx.lineTo(b0.x, b0.y); ctx.stroke();
        }
        if (strands && fr > 0.3) { // fine strands: 6 glowing lines along the ribbon at fixed offsets across its width
          const shimmer = 0.5 + 0.5 * Math.sin(tSec * 0.9 - q.t * 2.2);
          ctx.globalAlpha = (0.12 + 0.2 * shimmer) * fr * f * dm * ef;
          ctx.strokeStyle = `hsl(${hue + 22} 95% ${dark ? 86 : 70}%)`; ctx.lineWidth = 0.8; ctx.lineCap = "butt";
          ctx.beginPath();
          for (const o of STRAND_OFFSETS) { ctx.moveTo(a0.x + (b0.x - a0.x) * o, a0.y + (b0.y - a0.y) * o); ctx.lineTo(a1.x + (b1.x - a1.x) * o, a1.y + (b1.y - a1.y) * o); }
          ctx.stroke(); ctx.lineCap = "round";
        }
        if (effects && !lite && fr > 0.15) { // light that travels with the timeline position (and leans towards the pointer): cyan band across the ribbon
          const pw = pulseWeight(q.i, q.fqr + ptr.x * 14, 11);
          if (pw > 0.03) {
            ctx.globalAlpha = pw * 0.3 * fr * f * dm * ef; ctx.fillStyle = `hsl(192 100% ${dark ? 72 : 55}%)`;
            ctx.beginPath(); ctx.moveTo(A0.x, A0.y); ctx.lineTo(A1.x, A1.y); ctx.lineTo(B1.x, B1.y); ctx.lineTo(B0.x, B0.y); ctx.closePath(); ctx.fill();
          }
        }
        const wA = Math.max(0, 1 - Math.abs(q.i - q.fqr) / 46); // warm amber glow on the edge near the focus
        if (wA > 0.02) {
          ctx.strokeStyle = col.amber; ctx.lineCap = "round";
          if (dark) { ctx.globalAlpha = wA * 0.16 * fr * ef; ctx.lineWidth = 9; ctx.beginPath(); ctx.moveTo(a0.x, a0.y); ctx.lineTo(a1.x, a1.y); ctx.moveTo(b1.x, b1.y); ctx.lineTo(b0.x, b0.y); ctx.stroke(); }
          ctx.globalAlpha = wA * (0.35 + 0.6 * fr) * ef; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(a0.x, a0.y); ctx.lineTo(a1.x, a1.y); ctx.moveTo(b1.x, b1.y); ctx.lineTo(b0.x, b0.y); ctx.stroke();
        }
      } else if (e.kind === "s") {
        const r = e.sp.size * (0.7 + 0.5 * clamp(e.p.scale / cam.focusScale, 0.3, 1.4));
        ctx.globalAlpha = e.sp.a * (0.35 + 0.55 * e.front) * (dark ? 1 : 0.6);
        ctx.strokeStyle = ctx.fillStyle = dark ? "#e9ecff" : "#ffffff";
        ctx.lineWidth = 0.7;
        ctx.beginPath(); ctx.arc(e.p.x, e.p.y, r * 0.8, 0, TAU); ctx.fill();
        ctx.beginPath(); ctx.moveTo(e.p.x - r * 2.6, e.p.y); ctx.lineTo(e.p.x + r * 2.6, e.p.y); ctx.moveTo(e.p.x, e.p.y - r * 2.6); ctx.lineTo(e.p.x, e.p.y + r * 2.6); ctx.stroke();
      } else if (e.kind === "u") {
        ctx.globalAlpha = 0.55; ctx.lineWidth = 2; ctx.strokeStyle = dark ? "rgba(167,139,250,0.8)" : "rgba(109,40,217,0.7)";
        ctx.beginPath(); e.pts.forEach((p, k) => (k ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.stroke();
      } else if (e.kind === "t") {
        const sc = Math.min(e.a.p.scale, e.b.p.scale) / cam.focusScale;
        const mx = (e.a.p.x + e.b.p.x) / 2, my = (e.a.p.y + e.b.p.y) / 2 - 40 * Math.max(0.3, sc);
        const hs = hookStrength({ a: e.a.i, b: e.b.i, focusIdx, forks: forkSet }); // full near the focus and at forks, faint elsewhere
        ctx.globalAlpha = depthFade(e.depth, R, W_HALF) * hs;
        ctx.beginPath(); ctx.moveTo(e.a.p.x, e.a.p.y); ctx.quadraticCurveTo(mx, my, e.b.p.x, e.b.p.y);
        if (dark && hs >= 1) { ctx.strokeStyle = "rgba(255,159,46,0.18)"; ctx.lineWidth = 7 * Math.max(0.4, sc); ctx.stroke(); }
        ctx.strokeStyle = col.thread; ctx.lineWidth = 2.2 * Math.max(0.5, sc); ctx.stroke();
        if (effects && !lite && !reduce() && hs >= 0.6) { // a small light travels along the link; the links of the focused page glow cyan (the active memory path)
          const hot = e.a.i === focusIdx || e.b.i === focusIdx;
          for (const tp of trailPoints(trailPhase(tSec, e.a.i * 31 + e.b.i, hot ? 0.7 : 0.45), 5)) {
            const q = bezierPoint(e.a.p, { x: mx, y: my }, e.b.p, tp.t);
            ctx.globalAlpha = tp.a * (hot ? 0.95 : 0.6) * hs; ctx.fillStyle = hot ? "#7ff3ff" : "#ffcf8a";
            ctx.beginPath(); ctx.arc(q.x, q.y, (hot ? 2.8 : 2.2) * tp.r * Math.max(0.5, sc), 0, TAU); ctx.fill();
          }
        }
      } else if (e.kind === "p") {
        const r = e.pa.size * (0.8 + 0.4 * clamp(e.p.scale / cam.focusScale, 0.3, 1.4));
        ctx.globalAlpha = e.pa.a * (0.3 + 0.6 * e.front);
        ctx.fillStyle = dark ? "#cfd6ff" : "#ffffff";
        ctx.beginPath(); ctx.arc(e.p.x, e.p.y, r, 0, TAU); ctx.fill();
      } else {
        drawDot(e.c, e.depth);
      }
    }
    // month watermark: a big, very faint month name on the ribbon near the focus, skewed along it
    if (n) {
      const fnode = proj[focusIdx], month = new Date(nodes[focusIdx].time).toLocaleDateString([], { month: "long" });
      ctx.font = `800 100px ${MONO}`;
      let tw = wmWidth.get(month);
      if (tw === undefined) { tw = ctx.measureText(month).width; wmWidth.set(month, tw); }
      const wm = watermarkPlan({ W, H: comp ? comp.rowTop - 8 : RH, anchor: fnode.p, tangent: { x: fnode.tx, y: fnode.ty }, textWidth100: tw, facing: quads[fq].facing });
      if (wm) {
        ctx.save(); ctx.translate(wm.cx, wm.cy); ctx.rotate(wm.angle); ctx.transform(1, 0, wm.skew, 1, 0, 0);
        ctx.font = `800 ${wm.font}px ${MONO}`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.globalAlpha = wm.alpha; ctx.fillStyle = dark ? "#b9a4ff" : "#6d28d9"; ctx.fillText(month, 0, 0);
        ctx.globalAlpha = wm.alpha * 0.8; ctx.lineWidth = 1.2; ctx.strokeStyle = dark ? "#ffb25a" : "#b45309"; ctx.strokeText(month, 0, 0);
        ctx.restore();
      }
    }
    // soft fade at the edges instead of a hard cut (and nothing below the ribbon area)
    {
      const fb = Math.min(110, RH * 0.2), ft = Math.min(60, RH * 0.1), fs = Math.min(80, W * 0.06);
      ctx.save(); ctx.globalCompositeOperation = "destination-out";
      const fade = (x0, y0, x1, y1, rx, ry, rw, rh) => { const gr = ctx.createLinearGradient(x0, y0, x1, y1); gr.addColorStop(0, "rgba(0,0,0,0)"); gr.addColorStop(1, "rgba(0,0,0,1)"); ctx.fillStyle = gr; ctx.fillRect(rx, ry, rw, rh); };
      fade(0, RH - fb, 0, RH, 0, RH - fb, W, H - RH + fb);
      fade(0, ft, 0, 0, 0, 0, W, ft);
      if (mode === "loop") { // Loop: unchanged
        fade(fs, 0, 0, 0, 0, 0, fs, H);
        fade(W - fs, 0, W, 0, W - fs, 0, fs, H);
      } else if (!bleed) { // open layouts that still end inside the canvas: eased fade over 6% of the width. Flow bleeds past the edges, so it has none
        const sf = sideFade(W);
        const eased = (x0, x1) => { const gr = ctx.createLinearGradient(x0, 0, x1, 0); for (const [p, a] of sf.stops) gr.addColorStop(p, `rgba(0,0,0,${a})`); ctx.fillStyle = gr; };
        eased(0, sf.width); ctx.fillRect(0, 0, sf.width, H);
        eased(W, W - sf.width); ctx.fillRect(W - sf.width, 0, sf.width, H);
      }
      ctx.restore();
    }
    ctx = mainCtx;
    ctx.globalAlpha = 1;
    ctx.drawImage(layer.c, 0, 0, W, H);

    // small glowing dot on the ribbon for every node; ticks and labels only at day changes
    function drawDot(c, depth) {
      const id = c.nd.id, sc = clamp(c.p.scale / cam.focusScale, 0.5, 1.3);
      const isFocus = c.i === focusIdx;
      const r = (cardIdx.has(c.i) ? 4.2 : 3.4) * sc, alpha = 0.55 + 0.45 * depthFade(depth, R, W_HALF);
      const sel = marks.selected === id || hoverId === id;
      ctx.globalAlpha = alpha;
      if (tickSet.has(c.i)) { // tick across the ribbon + one short date label
        const len = Math.hypot(c.tx, c.ty) || 1, nx = -c.ty / len, ny = c.tx / len, tl = 8 * sc;
        ctx.strokeStyle = dark ? "rgba(214,222,255,0.8)" : "rgba(255,255,255,0.9)"; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(c.p.x + nx * (r + 3), c.p.y + ny * (r + 3)); ctx.lineTo(c.p.x + nx * (r + 3 + tl), c.p.y + ny * (r + 3 + tl)); ctx.stroke();
        ctx.fillStyle = dark ? "rgba(224,230,255,0.9)" : "rgba(255,255,255,0.95)"; ctx.font = `${10.5 * sc}px system-ui, sans-serif`; ctx.textBaseline = "middle";
        const label = new Date(c.nd.time).toLocaleDateString([], { month: "short", day: "numeric" });
        const lx = c.p.x + nx * (r + 6 + tl), ly = c.p.y + ny * (r + 6 + tl);
        ctx.fillText(label, nx < -0.3 ? lx - ctx.measureText(label).width : lx, ly);
      }
      const fl = effects && !lite && !reduce(); // memory nodes float a little and cast a soft shadow, so they sit above the ribbon
      const by = fl ? bobFor(tSec, c.i, alpha, 2.4 * sc) - (sel || isFocus ? 3 * sc : 0) : 0;
      if (fl) { const sh = shadowFor(r, alpha); ctx.save(); ctx.globalAlpha = alpha * sh.alpha; ctx.fillStyle = dark ? "#02030f" : "#28206a"; ctx.beginPath(); ctx.ellipse(c.p.x, c.p.y + sh.dy, sh.rx, sh.ry, 0, 0, TAU); ctx.fill(); ctx.restore(); }
      if (effects || sel || isFocus) { ctx.fillStyle = sel || isFocus ? "rgba(255,159,46,0.3)" : "rgba(255,159,46,0.26)"; ctx.beginPath(); ctx.arc(c.p.x, c.p.y + by, r * 2.6, 0, TAU); ctx.fill(); }
      ctx.fillStyle = sel || isFocus ? ACCENT : "#ffd08a"; ctx.beginPath(); ctx.arc(c.p.x, c.p.y + by, r * (sel || isFocus ? 1.4 : 1), 0, TAU); ctx.fill();
      if (marks.pulse && marks.pulse.id === id) { ctx.save(); ctx.globalAlpha = marks.pulse.strength * (1 - marks.pulse.phase); ctx.strokeStyle = "#7ff3ff"; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(c.p.x, c.p.y, r * (2.4 + 8 * marks.pulse.phase), 0, TAU); ctx.stroke(); ctx.restore(); } // search pulse
      const rc = ringColour(id) || (marks.selected === id ? ACCENT : null);
      if (rc) { ctx.strokeStyle = rc; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(c.p.x, c.p.y, r * 2.4, 0, TAU); ctx.stroke(); }
      dots.push({ id, x: c.p.x, y: c.p.y, r: Math.max(9, r * 2.4), depth });
    }

    // ---- at most 5 cards on a gentle curve over the lower ribbon (focus 1.0, neighbours .75 and .6) ----
    const slotRect = new Map(plan.slots.map((sl) => [sl.slot, sl]));
    for (const a of slotAssign) {
      const sl = slotRect.get(a.slot), nd = nodes[a.index], id = nd.id;
      const w = sl.w, h = sl.h, sel = marks.selected === id, centre = a.slot === 0, sc = sl.scale;
      const dp = proj[a.index].p;
      // leader to the node's dot: full strength for the focus card, a faint short stub for the others
      if (!proj[a.index].off) {
        const ty0 = sl.cy - h / 2, ddx = dp.x - sl.cx, ddy = dp.y - ty0, dd = Math.hypot(ddx, ddy) || 1, len = centre ? Math.min(dd, comp ? LEADER_MAX : Infinity) : Math.min(dd, 36);
        ctx.globalAlpha = centre ? 0.8 : 0.2; ctx.strokeStyle = centre ? "#7ff3ff" : ACCENT; ctx.lineWidth = centre ? 1.2 : 1;
        ctx.beginPath(); ctx.moveTo(sl.cx, ty0); ctx.lineTo(sl.cx + (ddx / dd) * len, ty0 + (ddy / dd) * len); ctx.stroke();
      }
      ctx.save(); ctx.translate(sl.cx, sl.cy); ctx.rotate(sl.angle);
      const x = -w / 2, y = -h / 2, rad = 12 * sc + 3;
      ctx.globalAlpha = sl.alpha;
      if (centre || sel) for (const [lw, al] of [[18, 0.08], [11, 0.15], [5, 0.3]]) { ctx.strokeStyle = `rgba(110,230,255,${al})`; ctx.lineWidth = lw; rr(x, y, w, h, rad); ctx.stroke(); }
      ctx.fillStyle = dark ? "rgba(14,9,20,0.9)" : "rgba(34,20,12,0.88)";
      ctx.strokeStyle = centre || sel ? "#7ff3ff" : "rgba(255,180,90,0.45)"; ctx.lineWidth = centre || sel ? 2 : 1; // the same card frame as the 3D view
      rr(x, y, w, h, rad); ctx.fill(); ctx.stroke();
      // thumbnail (or a tile) on the left
      const pad = Math.max(6, h * 0.09), th = h - 2 * pad, tw = Math.min(th * 1.12, w * 0.4), tx = x + pad, ty = y + pad;
      ctx.save(); rr(tx, ty, tw, th, 7 * sc); ctx.clip();
      const bm = bitmaps.get(id);
      if (bm) { const s2 = Math.max(tw / bm.width, th / bm.height), sw = tw / s2, sh = th / s2; ctx.drawImage(bm, (bm.width - sw) / 2, 0, sw, Math.min(bm.height, sh), tx, ty, tw, th); }
      else drawTile(nd, tx, ty, tw, th, sc);
      ctx.restore();
      // title (monospace, 2 lines) and the date with a small calendar glyph
      const gx = tx + tw + pad, gw = x + w - pad - gx, fs = clamp(h * 0.105, 9.5, 17.5), lh = fs * 1.22;
      ctx.textBaseline = "top"; ctx.textAlign = "start";
      ctx.fillStyle = "#f6ebdd"; ctx.font = `700 ${fs}px ${MONO}`;
      const lines = clampLines(nd.title || nd.url || "", 2, gw, (t) => ctx.measureText(t).width);
      lines.forEach((ln, k) => ctx.fillText(ln, gx, ty + 2 + k * lh));
      const dfs = Math.max(9, fs * 0.8), dy = ty + th - dfs - 2;
      drawCalendar(gx, dy - 1, dfs + 1);
      ctx.fillStyle = "#e9c9a6"; ctx.font = `${dfs}px ${MONO}`;
      const when = new Date(nd.time).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" });
      ctx.fillText((nd.sample ? "SAMPLE " : nd.imported ? "IMPORTED " : "") + when, gx + dfs + 6, dy, gw - dfs - 6);
      const ring = (color, lw, dash) => { ctx.setLineDash(dash || []); ctx.strokeStyle = color; ctx.lineWidth = lw; rr(x - 3, y - 3, w + 6, h + 6, rad + 2); ctx.stroke(); ctx.setLineDash([]); };
      ctx.globalAlpha = Math.max(sl.alpha, 0.85);
      if (marks.found && marks.found.has(id)) ring(col.teal, 2.5);
      if (marks.pinned === id) ring(col.accent, 3, [6, 4]);
      if (marks.b === id) ring("#2dd4bf", 4);
      if (marks.a === id) ring("#a78bfa", 4);
      if (focused && centre) ring("#f6ebdd", 1.5, [3, 3]);
      ctx.restore();
      // diamond marker under the card, with a short leader
      const dmx = sl.cx, dmy = sl.cy + h / 2 + 8 + 12 * sc, ds = (centre ? 8 : 6) * (0.8 + 0.2 * sc);
      ctx.globalAlpha = sl.alpha; ctx.strokeStyle = ACCENT; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(dmx, sl.cy + h / 2 + 1); ctx.lineTo(dmx, dmy - ds); ctx.stroke();
      if (centre) { ctx.fillStyle = "rgba(255,159,46,0.22)"; ctx.beginPath(); ctx.arc(dmx, dmy, ds * 2.6, 0, TAU); ctx.fill(); }
      ctx.fillStyle = centre ? "#ffe2b0" : ACCENT;
      ctx.beginPath(); ctx.moveTo(dmx, dmy - ds); ctx.lineTo(dmx + ds, dmy); ctx.lineTo(dmx, dmy + ds); ctx.lineTo(dmx - ds, dmy); ctx.closePath(); ctx.fill();
      frame.push({ id, x: sl.bounds.x, y: sl.bounds.y, w: sl.bounds.w, h: sl.bounds.h, depth: 10 - Math.abs(a.slot) });
      if (centre) focusCard = { id, rect: { x: sl.bounds.x, y: sl.bounds.y, w: sl.bounds.w, h: sl.bounds.h } };
      wanted.push({ id, depth: -Math.abs(a.slot) });
    }
    ctx.globalAlpha = 1;

    // placeholder for a page without a screenshot: gradient tile, first letter of the site, host name
    function drawTile(nd, x, y, w, h, sc) {
      const t = tileSpec(nd.url);
      const gr = ctx.createLinearGradient(x, y, x + w, y + h);
      gr.addColorStop(0, `hsl(${t.hue1} 55% ${dark ? 34 : 40}%)`); gr.addColorStop(1, `hsl(${t.hue2} 60% ${dark ? 18 : 26}%)`);
      ctx.fillStyle = gr; ctx.fillRect(x, y, w, h);
      ctx.fillStyle = "rgba(255,255,255,0.88)"; ctx.font = `800 ${h * 0.5}px ${MONO}`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(t.letter, x + w / 2, y + h * 0.42);
      if (h > 46) { ctx.font = `${Math.max(7.5, 9 * sc)}px ${MONO}`; ctx.fillStyle = "rgba(255,255,255,0.7)"; ctx.fillText(clip(t.host, w - 6, ctx), x + w / 2, y + h * 0.86); }
      ctx.textAlign = "start";
    }
    function drawCalendar(x, y, s2) { // small calendar glyph
      ctx.strokeStyle = ACCENT; ctx.lineWidth = 1.2;
      rr(x, y + s2 * 0.12, s2, s2 * 0.88, 2); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x, y + s2 * 0.42); ctx.lineTo(x + s2, y + s2 * 0.42);
      ctx.moveTo(x + s2 * 0.3, y); ctx.lineTo(x + s2 * 0.3, y + s2 * 0.26); ctx.moveTo(x + s2 * 0.7, y); ctx.lineTo(x + s2 * 0.7, y + s2 * 0.26); ctx.stroke();
    }

    // jump: a glowing arc from the anchor to the target, a marker riding it, a short streak and a
    // quickly ticking date counter. Exists only while a jump runs.
    if (jump) {
      const j = jumpAt(jump.plan, performance.now());
      if (!jump.arc) {
        const T = proj[jump.plan.to].p;
        const a0 = { x: ax, y: ay }, b0 = { x: clamp(T.x, 24, W - 24), y: clamp(T.y, 24, Math.max(24, RH - 24)) };
        jump.arc = { a: a0, b: b0, c: arcControl(a0, b0) };
      }
      const { a, b, c } = jump.arc, fade = 1 - 0.65 * j.t, hue = dark ? "255,159,46" : "79,70,229";
      ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.quadraticCurveTo(c.x, c.y, b.x, b.y);
      for (const [lw, al] of [[14, 0.07], [7, 0.16], [2.2, 0.85]]) { ctx.globalAlpha = al * fade; ctx.strokeStyle = `rgb(${hue})`; ctx.lineWidth = lw; ctx.stroke(); }
      for (let k = 1; k <= 10; k++) { // streak trailing behind the marker
        const t0 = Math.max(0, j.marker - k * 0.035), p0 = arcPoint(a, c, b, t0), p1 = arcPoint(a, c, b, Math.min(1, t0 + 0.022));
        ctx.globalAlpha = j.streak * (1 - k / 11) * 0.8; ctx.strokeStyle = `rgb(${hue})`; ctx.lineWidth = Math.max(1, 6 - k * 0.5);
        ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y); ctx.stroke();
      }
      const mk = arcPoint(a, c, b, j.marker);
      ctx.globalAlpha = 0.28 * fade + 0.1; ctx.fillStyle = `rgb(${hue})`; ctx.beginPath(); ctx.arc(mk.x, mk.y, 15, 0, TAU); ctx.fill();
      ctx.globalAlpha = 1; ctx.fillStyle = dark ? "#ffffff" : "#312e81"; ctx.beginPath(); ctx.arc(mk.x, mk.y, 5, 0, TAU); ctx.fill();
      const tn = nodes[clamp(j.counter, 0, Math.max(0, n - 1))];
      if (tn) {
        const label = new Date(tn.time).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" });
        ctx.font = "700 30px system-ui, sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.globalAlpha = 0.9 * Math.min(1, 1.4 - j.t); ctx.lineWidth = 7; ctx.strokeStyle = `rgba(${hue},0.35)`; ctx.strokeText(label, W / 2, 40);
        ctx.fillStyle = dark ? "#f2f6ff" : "#1e1b4b"; ctx.fillText(label, W / 2, 40);
        ctx.textAlign = "start";
      }
      ctx.globalAlpha = 1;
    }

    if (!frame.some((c) => c.id === (focusCard && focusCard.id))) focusCard = null;
    cards = frame.sort((a, b) => b.depth - a.depth);
    dotHits = dots.sort((a, b) => b.depth - a.depth);
    ctx.globalAlpha = 1;
    loadShots(wanted);
    if (flowOn || lastBranchKey) { // "Branch from <title>" chip for the focused node
      const bi = flowOn ? branchInfo(flow, nodes, fIdx) : null;
      const r0 = focusCard ? focusCard.rect : null;
      const key = bi && r0 ? `${bi.branch}|${Math.round(r0.x)}|${Math.round(r0.y)}` : "";
      if (key !== lastBranchKey) { lastBranchKey = key; onBranch(bi && r0 ? { ...bi, rect: r0 } : null); }
    }
    if (m.pos !== lastReported) { lastReported = m.pos; try { onTravel(m.pos, nodes); } catch (e2) { console.warn(e2); } }
  }

  // helpers (hoisted below draw uses)
  function rr(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
  // Truncate with an ellipsis using a binary search (few measureText calls) and a small cache.
  const wmWidth = new Map(); // month name -> width at 100px
  const clipCache = new Map();
  function clip(s, max, c) {
    const key = `${c.font}|${Math.round(max)}|${s}`;
    const hit = clipCache.get(key);
    if (hit !== undefined) return hit;
    let out = s;
    if (c.measureText(s).width > max) {
      let lo = 1, hi = s.length - 1; // longest prefix that fits with the ellipsis
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (c.measureText(s.slice(0, mid) + "…").width <= max) lo = mid; else hi = mid - 1;
      }
      out = s.slice(0, lo) + "…";
    }
    if (clipCache.size > 400) clipCache.clear();
    clipCache.set(key, out);
    return out;
  }

  // Thumbnails: only the nearest few cards, as small bitmaps; the rest are closed.
  function loadShots(wanted) {
    wanted.sort((a, b) => b.depth - a.depth);
    const keep = new Set(wanted.slice(0, 8).map((w) => w.id));
    const sel = getMarks().selected; if (sel) keep.add(sel);
    for (const id of keep) {
      const nd = index.get(id);
      if (!nd || !nd.hasShot || bitmaps.has(id) || loading.has(id)) continue;
      loading.add(id);
      getShot(id).then(async (blob) => {
        if (!blob) return;
        let bm;
        try { bm = await createImageBitmap(blob, { resizeWidth: 360 }); } catch { bm = await createImageBitmap(blob); }
        loading.delete(id);
        if (!index.has(id)) { bm.close(); return; }
        bitmaps.set(id, bm);
        schedule();
      }).catch(() => {}).finally(() => loading.delete(id));
    }
    if (bitmaps.size > MAX_BITMAPS) {
      for (const [id, bm] of bitmaps) {
        if (bitmaps.size <= MAX_BITMAPS) break;
        if (!keep.has(id)) { bm.close(); bitmaps.delete(id); }
      }
    }
  }
  function dropBitmaps() { for (const bm of bitmaps.values()) bm.close(); bitmaps.clear(); }

  // ---------- input ----------
  let drag = null, moved = false, lastStep = 0;
  // wheel / trackpad: the dominant axis wins, so vertical scroll, two-finger horizontal swipes
  // and shift+wheel all add velocity. The page itself never scrolls here.
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    if (e.ctrlKey) { api.zoomAt(wheelFactor(e.deltaY, e.deltaMode, true), e.clientX, e.clientY); return; } // pinch or Ctrl+wheel zooms; the plain wheel still travels through time
    const n = nodeCount();
    if (!n) return;
    const amount = wheelAmount(e);
    if (!amount) return;
    interrupt();
    onHover(null);
    if (reduce()) { // no inertia: one whole node per accepted event
      const now = performance.now();
      if (now - lastStep < 150) return;
      lastStep = now;
      m = stepNodes(m, Math.sign(amount), n);
      schedule();
      return;
    }
    m = addVelocity(m, wheelSteps(amount));
    wake();
  }, { passive: false });
  canvas.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    interrupt();
    onHover(null); hoverId = null;
    m = { pos: m.pos, vel: 0, snap: null }; // grab the ribbon
    drag = { x: e.clientX, y: e.clientY, pos: m.pos, samples: [[performance.now(), m.pos]], orbit: e.altKey || e.shiftKey };
    moved = false;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (effects && !reduce()) { ptrTarget = scalePointer(normalizePointer(e.clientX, e.clientY, canvas.getBoundingClientRect()), e.pointerType === "touch" ? TOUCH_GAIN : 1); wake(); } // a touch leans the view less than a mouse
    if (!drag) {
      const r = canvas.getBoundingClientRect();
      const t = hoverTarget(e.clientX - r.left, e.clientY - r.top, cards, dotHits);
      canvas.style.cursor = t ? "pointer" : "";
      const id = t ? t.id : null;
      if (id !== hoverId) { hoverId = id; schedule(); onHover(t ? { id, rect: t.rect, kind: t.kind } : null); }
      return;
    }
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!moved && Math.hypot(dx, dy) > 5) moved = true;
    if (moved && drag.orbit) { const o = manualOrbit(dx, dy); yawOff = o.yaw; pitchOff = o.pitch; schedule(); return; } // Alt + drag: orbit the camera, the timeline stays where it is
    if (moved) { // the ribbon slides with the pointer; in arc/loop it also tilts and turns a little
      const r = dragView(mode, drag.pos, dx, dy, nodeCount());
      m = { pos: r.pos, vel: 0, snap: null };
      yawOff = r.yawOff; pitchOff = r.pitchOff;
      drag.samples.push([performance.now(), r.pos]);
      if (drag.samples.length > 12) drag.samples.shift();
      schedule();
    }
  });
  const endDrag = () => {
    if (drag && moved && !drag.orbit) { // let go: carry the speed on as inertia, then snap
      m = reduce() ? stepNodes(m, 0, nodeCount()) : setVelocity(m, releaseVelocity(drag.samples, performance.now()));
    }
    drag = null;
    wake();
    setTimeout(() => { moved = false; }, 0);
  };
  canvas.addEventListener("pointerup", endDrag);
  canvas.addEventListener("pointercancel", endDrag);
  canvas.addEventListener("click", (e) => {
    if (moved || performance.now() - zoomStamp < 280) return; // a zoom never selects a card
    canvas.focus({ preventScroll: true });
    const id = hit(e.clientX, e.clientY);
    if (id) { const i = nodes.findIndex((x) => x.id === id); if (i >= 0) goto(i); onSelect(id); }
  });
  canvas.addEventListener("dblclick", (e) => {
    const id = hit(e.clientX, e.clientY);
    if (id) { onOpen(id); return; }
    if (zvT.z >= ZV_MAX - 0.02) api.zoomReset(); else api.zoomAt(1.8, e.clientX, e.clientY); // double-click on empty space: zoom into that spot (at the limit: back to the start)
  });
  canvas.addEventListener("keydown", (e) => {
    const n = nodeCount();
    if (!n) return;
    const base = m.snap !== null ? m.snap : Math.round(m.pos);
    const step = (d) => { e.preventDefault(); kbHover = true; onHover(null); interrupt(); goto(clamp(base + d, 0, n - 1)); };
    const lane = (dir) => { // Flow: Up/Down at a fork moves onto the branch above or below, or back to the trunk
      if (mode !== "flow" || !flow || !flow.branches.length || flow.n !== n) return false;
      const t = laneStep(flow, clamp(base, 0, n - 1), dir);
      if (t === null) return false;
      e.preventDefault(); kbHover = true; onHover(null); interrupt(); goto(t);
      return true;
    };
    if (e.key === "ArrowUp" && lane(1)) return;
    if (e.key === "ArrowDown" && lane(-1)) return;
    if (e.key === "ArrowRight" || e.key === "ArrowUp") step(1);
    else if (e.key === "ArrowLeft" || e.key === "ArrowDown") step(-1);
    else if (e.key === "Home") { e.preventDefault(); goto(0); }
    else if (e.key === "End") { e.preventDefault(); goto(n - 1); }
    else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); interrupt(); onSelect(nodes[clamp(Math.round(m.pos), 0, n - 1)].id); }
  });
  canvas.addEventListener("pointerleave", () => { ptrTarget = { x: 0, y: 0 }; wake(); if (hoverId) { hoverId = null; schedule(); onHover(null); } });
  canvas.addEventListener("focus", () => { kbHover = canvas.matches(":focus-visible"); schedule(); wake(); });
  canvas.addEventListener("blur", () => { kbHover = false; schedule(); });

  function dotAt(cx, cy) {
    const r = canvas.getBoundingClientRect();
    const x = cx - r.left, y = cy - r.top;
    let best = null, bd2 = Infinity;
    for (const d of dotHits) { const d2 = (x - d.x) ** 2 + (y - d.y) ** 2; if (d2 <= d.r * d.r && d2 < bd2) { best = d.id; bd2 = d2; } }
    return best;
  }
  function cardAt(cx, cy) {
    const r = canvas.getBoundingClientRect();
    const x = cx - r.left, y = cy - r.top;
    for (const c of cards) if (x >= c.x && x <= c.x + c.w && y >= c.y && y <= c.y + c.h) return c.id;
    return null;
  }
  function hit(cx, cy) { return cardAt(cx, cy) || dotAt(cx, cy); }

  const ro = new ResizeObserver(() => schedule());
  ro.observe(canvas);
  document.addEventListener("visibilitychange", () => { if (document.hidden) fxStop(); else { schedule(); fxStart(); if (!isIdle()) wake(); } });
  window.addEventListener("focus", () => { schedule(); fxStart(); });
  window.addEventListener("blur", fxStop);

  api = {
    setNodes(all, totalCount, anchor = null, keepId = null) {
      lastAll = all; lastTotal = totalCount; lastAnchor = anchor;
      const atNewest = !nodes.length || m.pos >= nodes.length - 1 - 1e-6;
      nodes = windowAround(all, anchor, stripCount(zoom)); // the newest 60 (more when zoomed out), or the window around the chosen time
      index = new Map(nodes.map((x) => [x.id, x]));
      total = totalCount;
      for (const id of [...bitmaps.keys()]) if (!index.has(id)) { bitmaps.get(id).close(); bitmaps.delete(id); }
      flow = buildFlow(nodes); geom = flowGeometry(flow, nodes.length); geomFit = null; lastBranchKey = ""; geomVersion++; compCache = null;
      intro = null; jump = null;
      const keepAt = keepId ? nodes.findIndex((x) => x.id === keepId) : -1;
      m = makeMotion(nodes.length ? (keepAt >= 0 ? keepAt : atNewest ? nodes.length - 1 : clamp(Math.round(m.pos), 0, nodes.length - 1)) : 0);
      lastReported = NaN;
      schedule(); fxStart();
    },
    redraw() { schedule(); fxStart(); },
    setLayout(md) { mode = normalizeLayout(md); yawOff = 0; pitchOff = 0; schedule(); },
    getLayout: () => mode,
    getFlow: () => flow,
    getPos: () => m.pos,
    getNodes: () => nodes,
    isIdle,
    // scrubber / search / click: a far target runs the jump effect, a near one eases; instant = follow a drag
    goToIndex(i, instant = false) { goto(i, instant); },
    goToPos(pos) { if (nodeCount()) { interrupt(); m = { pos: clamp(pos, 0, nodeCount() - 1), vel: 0, snap: null }; wake(); } },
    // first look: sweep from the oldest to the newest page. Returns false when it is skipped.
    playIntro() {
      if (intro || jump) return false;
      const plan = introPlan(nodeCount(), { reduced: reduce(), played: false, startMs: performance.now() });
      if (!plan) return false;
      intro = { plan };
      m = makeMotion(0);
      wake();
      return true;
    },
    isLite: () => lite,
    // zoom: factor > 1 in, < 1 out. Out shows more of the ribbon (up to 300 pages drawn); the focused page stays in view.
    // zoom towards a screen point (client px). At 100% zooming OUT shows more of the ribbon (the page window grows); zooming IN while
    // the window is larger first brings the window back; otherwise the picture scales about the cursor (up to 400%).
    zoomAt(factor, cx, cy) {
      zoomStamp = performance.now();
      if ((factor < 1 && zvT.z <= 1.0001) || (factor > 1 && zoom > 1.0001)) return api.windowZoom(factor);
      const r = canvas.getBoundingClientRect();
      zvT = zoomAbout(zvT, factor, cx - r.left, cy - r.top, W, H);
      wake(); onZoom(zoom, nodes.length, lastTotal);
      return zvT.z;
    },
    zoomBy(factor) { const r = canvas.getBoundingClientRect(); return api.zoomAt(factor, r.left + r.width / 2, r.top + r.height / 2); },
    getZoomPercent: () => percentOf(zvT.z, zoom),
    windowZoom(factor) {
      const z = stripZoomBy(zoom, factor);
      if (z === zoom) return zoom;
      const keep = nodes[clamp(Math.round(m.pos), 0, Math.max(0, nodes.length - 1))];
      zoom = z;
      api.setNodes(lastAll, lastTotal, lastAnchor, keep ? keep.id : null);
      onZoom(zoom, nodes.length, lastTotal);
      return zoom;
    },
    zoomReset() { zvT = { z: 1, tx: 0, ty: 0 }; zoomStamp = performance.now(); if (zoom !== 1) api.windowZoom(1 / zoom); else { wake(); onZoom(zoom, nodes.length, lastTotal); } return 1; }, // back to the original view
    zoomMax() { return api.windowZoom(zoom / STRIP_ZOOM_MAX); },
    getZoom: () => zoom,
    setEffects(v) { effects = !!v; slow.reset(); if (effects) fxStart(); else fxStop(); schedule(); },
    isEffects: () => effects,
    getTiming(reset = false) { const r = { frames: timing.all, avgMs: timing.n ? timing.sum / timing.n : 0, maxMs: timing.max }; if (reset) { timing.n = 0; timing.sum = 0; timing.max = 0; } return r; },
    travelTo(id) {
      const i = nodes.findIndex((x) => x.id === id);
      if (i < 0) return false;
      goto(i);
      return true;
    },
    has: (id) => index.has(id),
    hitTest: hit,
    count: () => nodes.length,
    capped: () => total > nodes.length,
    release() { fxStop(); if (loopRaf) { cancelAnimationFrame(loopRaf); loopRaf = 0; } dropBitmaps(); },
  };
  return api;
}
