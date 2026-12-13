import test from "node:test";
import assert from "node:assert/strict";
import {
  makeMotion, addVelocity, setVelocity, easeTo, stepNodes, stepMotion, isMotionIdle, relax,
  SNAP_SPEED, MAX_VEL, shouldJump, jumpPlan, jumpAt, JUMP_MIN_NODES, JUMP_MS, arcControl, arcPoint,
  introPlan, introAt, INTRO_MS, easeInOutCubic,
} from "../lib/motion.js";
import { focusU, phaseWindow, anchorFor, tangentAngle, phaseYaw, fitFocal, LAYOUTS, MARGIN_U, ribbonPoint } from "../lib/layout.js";
import { dragView, releaseVelocity, DRAG_PX_PER_NODE } from "../lib/input.js";
import { scrubScale, scrubberModel, markerLabel, labelEvery } from "../lib/scrubber.js";
import { sheetMaxHeight, sheetHeight, stripAreaHeight, SHEET_MIN } from "../lib/sheet.js";

const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) < e, `${a} !~ ${b}`);
const run = (m, secs, n, reduced = false, dt = 1 / 60) => { for (let t = 0; t < secs; t += dt) m = stepMotion(m, dt, n, reduced); return m; };

// ---------- phase mapping ----------
test("phase: focus u rises with the phase, ends at the margins; window centred on the focus", () => {
  near(focusU(0, 60), MARGIN_U); near(focusU(59, 60), 1 - MARGIN_U); near(focusU(0, 1), 0.5);
  let prev = -1;
  for (let p = 0; p <= 59; p += 0.5) { const u = focusU(p, 60); assert.ok(u > prev); prev = u; }
  for (const mode of LAYOUTS) {
    const w = phaseWindow(mode, 0.4);
    near(w.u0 + w.len / 2, 0.4);
    assert.ok(mode === "loop" ? w.len === 1 : w.len > 1);
  }
});

test("phase: anchor, tangent angle and yaw are finite, bounded and continuous (no jumps while sliding)", () => {
  for (const mode of LAYOUTS) {
    const a = anchorFor(mode);
    assert.ok(a.x === 0.5 && a.y > 0.4 && a.y < 0.7);
    let prev = null;
    for (let k = 0; k <= 400; k++) {
      const u = MARGIN_U + (k / 400) * (1 - 2 * MARGIN_U);
      const ang = tangentAngle(mode, u), yaw = phaseYaw(mode, u);
      assert.ok(Number.isFinite(ang) && Number.isFinite(yaw) && Math.abs(yaw) < 1.2, `${mode} ${u}`);
      if (prev !== null) assert.ok(Math.abs(yaw - prev) < 0.06, `${mode}: yaw jumps at u=${u}`);
      prev = yaw;
    }
  }
  assert.equal(phaseYaw("line", 0.3), -0); // the band never rotates
  assert.ok(anchorFor("loop").y > anchorFor("line").y); // loop anchor sits lower than centre
});

test("fitFocal: finite, grows with the canvas, uses the ribbon area", () => {
  for (const mode of LAYOUTS) {
    const small = fitFocal(mode, 800, 300), big = fitFocal(mode, 1700, 600);
    assert.ok(Number.isFinite(small) && small > 0 && big > small);
    assert.ok(fitFocal(mode, 0, 0) > 0);
  }
});

// ---------- inertia and snap ----------
test("inertia: wheel velocity coasts forward, decays, then eases into a whole node", () => {
  let m = addVelocity(makeMotion(10), 1.5);
  assert.ok(m.vel > 0 && m.snap === null);
  const early = stepMotion(m, 1 / 60, 60);
  assert.ok(early.pos > 10 && early.vel < m.vel); // moved and slowing
  const end = run(m, 3, 60);
  assert.ok(Number.isInteger(end.pos) && end.pos > 11, `landed on node ${end.pos}`); // coasted at least a node past, landed on a node
  assert.ok(isMotionIdle(end));
  const neg = run(addVelocity(makeMotion(30), -1), 3, 60);
  assert.ok(neg.pos < 30 && Number.isInteger(neg.pos));
});

test("snap: a slow fractional position eases to the nearest node; ends are clamped; velocity is capped", () => {
  const s = run(makeMotion(12.4), 1, 60);
  assert.equal(s.pos, 12); assert.ok(isMotionIdle(s));
  assert.equal(run(makeMotion(12.6), 1, 60).pos, 13);
  const edge = run(addVelocity(makeMotion(58), 5), 3, 60);
  assert.equal(edge.pos, 59);
  const start = run(addVelocity(makeMotion(1), -5), 3, 60);
  assert.equal(start.pos, 0);
  assert.equal(addVelocity(makeMotion(0), 999).vel, MAX_VEL);
  assert.equal(setVelocity(makeMotion(3), NaN).vel, 0);
  assert.ok(Math.abs(stepMotion(addVelocity(makeMotion(5), 0.04), 1 / 60, 60).vel) < SNAP_SPEED); // tiny flick: no coasting
  assert.deepEqual(stepMotion(makeMotion(7), 1 / 60, 1), makeMotion(0)); // single node
  assert.ok(isMotionIdle(makeMotion(7)) && !isMotionIdle(makeMotion(7.3)) && !isMotionIdle(easeTo(makeMotion(7), 9)));
});

test("easeTo glides to the target node; large dt is capped (no overshoot)", () => {
  let m = easeTo(makeMotion(10), 14);
  let last = 10;
  for (let t = 0; t < 2; t += 1 / 60) { m = stepMotion(m, 1 / 60, 60); assert.ok(m.pos >= last && m.pos <= 14); last = m.pos; }
  assert.equal(m.pos, 14);
  const big = stepMotion(easeTo(makeMotion(0), 5), 10, 60);
  assert.ok(big.pos > 0 && big.pos <= 5);
});

test("reduced motion: no inertia, whole-node steps, instant", () => {
  assert.equal(stepMotion(setVelocity(makeMotion(10.4), 20), 1 / 60, 60, true).pos, 10);
  assert.deepEqual(stepNodes(makeMotion(10), 1, 60), { pos: 11, vel: 0, snap: null });
  assert.equal(stepNodes(makeMotion(59), 1, 60).pos, 59);
  assert.equal(stepNodes(makeMotion(0), -3, 60).pos, 0);
  assert.equal(stepNodes(easeTo(makeMotion(10), 12), 1, 60).pos, 13); // builds on the pending target
  assert.equal(stepMotion(easeTo(makeMotion(10), 15), 1 / 60, 60, true).pos, 15);
});

test("relax eases an offset back to exactly zero", () => {
  let v = 0.3;
  for (let i = 0; i < 400 && v !== 0; i++) v = relax(v, 1 / 60);
  assert.equal(v, 0);
  assert.ok(Math.abs(relax(0.3, 0.05)) < 0.3 && relax(0.3, 0.05) > 0);
  assert.equal(relax(NaN, 0.1), 0);
});

// ---------- jump ----------
test("jump: only for far targets, never under reduced motion", () => {
  assert.equal(shouldJump(10, 10 + JUMP_MIN_NODES), true);
  assert.equal(shouldJump(10, 12), false);
  assert.equal(shouldJump(40, 3), true);
  assert.equal(shouldJump(10, 50, true), false);
});

test("jump timing: about 600 ms, marker first then the ribbon settles, counter ticks through the range", () => {
  const plan = jumpPlan(5, 45, 1000);
  assert.equal(plan.dur, JUMP_MS); assert.ok(plan.dur >= 500 && plan.dur <= 700);
  const a = jumpAt(plan, 1000), mid = jumpAt(plan, 1000 + 0.35 * JUMP_MS), z = jumpAt(plan, 1000 + JUMP_MS), after = jumpAt(plan, 9999);
  assert.equal(a.marker, 0); assert.equal(a.pos, 5); assert.equal(a.counter, 5); assert.equal(a.done, false);
  assert.ok(mid.marker > 0.2 && mid.marker < 0.9 && mid.pos === 5); // ribbon has not moved yet while the marker rides
  assert.ok(mid.counter > 5 && mid.counter < 45);
  assert.equal(z.pos, 45); assert.equal(z.counter, 45); assert.equal(z.done, true); assert.equal(z.streak, 0);
  assert.equal(after.pos, 45);
  assert.equal(jumpAt(plan, 0).t, 0); // before the start
  let prevC = -1, prevP = -1;
  for (let ms = 0; ms <= JUMP_MS; ms += 10) { const j = jumpAt(plan, 1000 + ms); assert.ok(j.counter >= prevC && j.pos >= prevP && j.streak >= 0 && j.streak <= 1); prevC = j.counter; prevP = j.pos; }
  assert.ok(Math.max(...Array.from({ length: 61 }, (_, k) => jumpAt(plan, 1000 + k * 10).streak)) > 0.95); // streak peaks during the ride
  const back = jumpAt(jumpPlan(45, 5, 0), JUMP_MS);
  assert.equal(back.pos, 5);
});

test("jump arc: starts at a, ends at b, bows upwards, bounded", () => {
  const a = { x: 400, y: 300 }, b = { x: 900, y: 320 };
  const c = arcControl(a, b);
  assert.ok(c.y < Math.min(a.y, b.y), "bows upwards on screen");
  assert.deepEqual(arcPoint(a, c, b, 0), a);
  const e = arcPoint(a, c, b, 1); near(e.x, b.x); near(e.y, b.y);
  const m = arcPoint(a, c, b, 0.5); assert.ok(m.y < a.y && m.x > a.x && m.x < b.x);
  const flip = arcControl(b, a); assert.ok(flip.y < Math.min(a.y, b.y));
  const far = arcControl({ x: 0, y: 500 }, { x: 5000, y: 500 }); assert.ok(500 - far.y <= 160 + 1e-9);
  assert.ok(Number.isFinite(arcControl(a, a).x)); // same point
});

// ---------- intro ----------
test("intro: ~2.5 s sweep from oldest to newest, then settles; skipped when it should be", () => {
  const p = introPlan(40, { startMs: 100 });
  assert.equal(p.dur, INTRO_MS); assert.equal(p.from, 0); assert.equal(p.to, 39);
  assert.equal(introAt(p, 100).pos, 0);
  assert.equal(introAt(p, 100 + INTRO_MS).pos, 39); assert.equal(introAt(p, 100 + INTRO_MS).done, true);
  let prev = -1; for (let ms = 0; ms <= INTRO_MS; ms += 50) { const r = introAt(p, 100 + ms); assert.ok(r.pos >= prev); prev = r.pos; }
  near(introAt(p, 100 + INTRO_MS / 2).pos, 19.5, 1e-9); // symmetric ease
  assert.equal(introPlan(2), null); assert.equal(introPlan(0), null);
  assert.equal(introPlan(10, { reduced: true }), null);
  assert.equal(introPlan(10, { played: true }), null);
  assert.notEqual(introPlan(3), null);
  assert.equal(easeInOutCubic(2), 1); assert.equal(easeInOutCubic(-1), 0);
});

// ---------- drag / release ----------
test("dragView: horizontal drag always slides; tilt and yaw only in arc and loop; all clamped", () => {
  const l = dragView("line", 10, 52, 80, 60);
  near(l.pos, 10 - 52 / DRAG_PX_PER_NODE); assert.equal(l.yawOff, 0); assert.equal(l.pitchOff, 0);
  const o = dragView("loop", 10, 100, 50, 60);
  near(o.yawOff, 0.15); near(o.pitchOff, 0.1);
  assert.equal(dragView("arc", 10, 9999, 9999, 60).yawOff, 0.35); assert.equal(dragView("arc", 10, -9999, -9999, 60).pitchOff, -0.25);
  assert.equal(dragView("loop", 1, 9999, 0, 60).pos, 0); assert.equal(dragView("loop", 58, -9999, 0, 60).pos, 59);
  assert.equal(dragView("loop", 3, 10, 0, 1).pos, 0);
});

test("releaseVelocity uses only the last ~100 ms", () => {
  const s = [[0, 10], [50, 10.5], [100, 11], [150, 11.5]];
  near(releaseVelocity(s, 150), 10, 1e-9);   // 1 node per 100 ms
  assert.equal(releaseVelocity([[0, 1]], 10), 0);
  assert.equal(releaseVelocity(s, 5000), 0);  // held still for a long time
  assert.equal(releaseVelocity([[100, 5], [100, 6]], 100), 0);
});

// ---------- scrubber scale ----------
test("scrubber scale: hours under 2 days, days under 14, weeks otherwise", () => {
  const H = 3600000, D = 24 * H, t0 = new Date(2026, 2, 3, 9, 30).getTime();
  assert.equal(scrubScale(5 * H), "hour"); assert.equal(scrubScale(2 * D - 1), "hour");
  assert.equal(scrubScale(2 * D), "day"); assert.equal(scrubScale(14 * D - 1), "day");
  assert.equal(scrubScale(14 * D), "week"); assert.equal(scrubScale(300 * D), "week");
  const hours = scrubberModel([t0, t0 + 6 * H, t0 + 20 * H]);
  assert.equal(hours.unit, "hour");
  assert.ok(hours.markers.length >= 19 && hours.markers.length <= 21);
  assert.ok(hours.markers.every((m) => new Date(m.t).getMinutes() === 0)); // on the hour
  const days = scrubberModel([t0, t0 + 5 * D]);
  assert.equal(days.unit, "day"); assert.ok(days.markers.every((m) => new Date(m.t).getHours() === 0));
  const weeks = scrubberModel([t0, t0 + 60 * D]);
  assert.equal(weeks.unit, "week"); assert.ok(weeks.markers.every((m) => new Date(m.t).getDay() === 1));
  assert.ok(scrubberModel([t0, t0 + 1.9 * D]).markers.length <= 60);
  assert.match(markerLabel("hour", new Date(2026, 2, 3, 14).getTime()), /2/);
  assert.match(markerLabel("day", new Date(2026, 2, 3).getTime()), /3/);
  assert.equal(labelEvery(1, 500), 1); assert.equal(labelEvery(24, 1200), 2); assert.equal(labelEvery(24, 100), 13);
});

// ---------- search sheet ----------
test("sheet height maths: about 35% of the window, minimum, content-sized, strip shrinks to fit", () => {
  assert.equal(sheetMaxHeight(1000), 350); assert.equal(sheetMaxHeight(900), 315);
  assert.equal(sheetMaxHeight(200), SHEET_MIN); assert.equal(sheetMaxHeight(NaN), SHEET_MIN); assert.equal(sheetMaxHeight(0), SHEET_MIN);
  assert.equal(sheetHeight(80, 1000), 80); assert.equal(sheetHeight(900, 1000), 350); assert.equal(sheetHeight(-5, 1000), 0); assert.equal(sheetHeight(undefined, 1000), 0);
  assert.equal(stripAreaHeight(1000, 300, 0), 700); assert.equal(stripAreaHeight(1000, 300, 350), 350);
  assert.equal(stripAreaHeight(400, 300, 350), 0);
  for (const h of [500, 800, 1080]) assert.ok(stripAreaHeight(h, 260, sheetMaxHeight(h)) > 0 || h < 600);
});
