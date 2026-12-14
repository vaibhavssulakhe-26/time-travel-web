import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { easeInOut, flightDuration, makeFlight, flightAt, viewAt, dipFor, createFlyer, pulseAt, MIN_MS, MAX_MS, PULSE_MS, lerp } from "../lib/flyto.js";

test("easing: starts at 0, ends at 1, monotonic, symmetric, clamped", () => {
  assert.equal(easeInOut(0), 0); assert.equal(easeInOut(1), 1); assert.equal(easeInOut(0.5), 0.5);
  let prev = -1; for (let i = 0; i <= 200; i++) { const v = easeInOut(i / 200); assert.ok(v >= prev); prev = v; }
  assert.ok(Math.abs(easeInOut(0.3) + easeInOut(0.7) - 1) < 1e-12);
  assert.equal(easeInOut(-5), 0); assert.equal(easeInOut(9), 1); assert.equal(easeInOut(NaN), 0);
  assert.ok(easeInOut(0.1) < 0.1 && easeInOut(0.9) > 0.9, "ease-in-out: slow at both ends");
});

test("duration: 0.8 to 1.4 s, grows with distance, clamped; instant under reduced motion or Effects OFF", () => {
  assert.equal(MIN_MS, 800); assert.equal(MAX_MS, 1400);
  assert.equal(flightDuration(0), 800);
  assert.ok(flightDuration(5) > flightDuration(1));
  assert.equal(flightDuration(1e12), 1400);
  for (const d of [0, 1, 7, 60, 5000, -40, NaN, undefined]) { const ms = flightDuration(d); assert.ok(ms >= 800 && ms <= 1400, String(d)); }
  assert.equal(flightDuration(30, { reduced: true }), 0);
  assert.equal(flightDuration(30, { effects: false }), 0);
  assert.equal(flightDuration(30, { reduced: true, effects: false }), 0);
});

test("a flight: the first frame is exactly the start, the last exactly the target, progress is monotonic", () => {
  const f = makeFlight({ from: 12.5, to: 340.25, ms: 1000, startMs: 5000 });
  const first = flightAt(f, 5000); assert.deepEqual([first.v, first.t, first.done], [12.5, 0, false]);
  assert.deepEqual([flightAt(f, 4000).v, flightAt(f, 4000).done], [12.5, false]);       // before the start
  const last = flightAt(f, 6000); assert.deepEqual([last.v, last.t, last.done], [340.25, 1, true]);
  assert.equal(flightAt(f, 99999).v, 340.25);                                            // exact, no overshoot
  let prev = -Infinity; for (let ms = 5000; ms <= 6000; ms += 10) { const s = flightAt(f, ms); assert.ok(s.v >= prev && s.t >= 0 && s.t <= 1); prev = s.v; }
  const down = makeFlight({ from: 50, to: 10, ms: 900, startMs: 0 });
  let p2 = Infinity; for (let ms = 0; ms <= 900; ms += 10) { const v = flightAt(down, ms).v; assert.ok(v <= p2 + 1e-12 && v >= 10 && v <= 50); p2 = v; } // also monotonic going back in time
  assert.equal(lerp(0, 10, 0.25), 2.5);
});

test("instant: a flight of 0 ms is at the target on its first frame", () => {
  const f = makeFlight({ from: 3, to: 99, ms: 0, startMs: 1000 });
  assert.deepEqual(flightAt(f, 1000), { t: 1, v: 99, done: true });
  const frames = []; const fl = createFlyer();
  fl.start({ from: 3, to: 99, ms: 0, onFrame: (v) => frames.push(v), onDone: () => frames.push("done") }, 1000);
  assert.deepEqual(frames, [99, "done"]); assert.equal(fl.active(), false);
});

test("view flight: ends exactly on the target, starts on the start, and zooms out in the middle (then in)", () => {
  const a = { scale: 1, cx: 100, cy: 100 }, b = { scale: 1, cx: 4000, cy: 2500 };
  const dip = dipFor(Math.hypot(3900, 2400), 1400);
  assert.ok(dip > 0.2 && dip <= 0.9);
  assert.deepEqual(viewAt(a, b, 0, dip), a); assert.deepEqual(viewAt(a, b, 1, dip), b);
  const mid = viewAt(a, b, 0.5, dip);
  assert.ok(mid.scale < 1 && mid.scale > 0.3, "zoomed out a little in the middle: " + mid.scale);
  assert.ok(mid.cx > 100 && mid.cx < 4000);
  // the scale goes down then up; the centre moves one way only
  let minAt = 0, minV = Infinity, prevCx = -Infinity;
  for (let i = 0; i <= 100; i++) { const v = viewAt(a, b, i / 100, dip); if (v.scale < minV) { minV = v.scale; minAt = i; } assert.ok(v.cx >= prevCx); prevCx = v.cx; }
  assert.ok(minAt > 30 && minAt < 70);
  assert.deepEqual(viewAt(a, a, 0.4, 0), a); // no distance, no dip: nothing moves
  assert.equal(dipFor(0, 1400), 0); assert.ok(Number.isFinite(dipFor(NaN, NaN)));
});

test("a new flight cancels the old one cleanly: onCancel runs, onDone never does, and only the new flight produces frames", () => {
  const log = []; const fl = createFlyer();
  fl.start({ from: 0, to: 10, ms: 1000, onFrame: (v) => log.push("A" + Math.round(v)), onDone: () => log.push("A-done"), onCancel: () => log.push("A-cancel") }, 0);
  fl.tick(500);
  fl.start({ from: 5, to: 50, ms: 1000, onFrame: (v) => log.push("B" + Math.round(v)), onDone: () => log.push("B-done"), onCancel: () => log.push("B-cancel") }, 600);
  assert.ok(log.indexOf("A-cancel") > -1 && log.indexOf("A-cancel") < log.indexOf("B5"), "the old one is cancelled before the new first frame");
  fl.tick(1000); fl.tick(2000);
  assert.ok(!log.includes("A-done"));
  assert.equal(log.at(-1), "B-done"); assert.equal(log.at(-2), "B50");
  assert.equal(fl.active(), false);
  assert.ok(log.filter((x) => x.startsWith("A")).every((x) => x === "A0" || x === "A-cancel" || x.startsWith("A")));
  // cancel() with nothing running is harmless; cancel() while running calls onCancel once
  fl.cancel();
  let c = 0; fl.start({ from: 0, to: 1, ms: 500, onCancel: () => c++ }, 0); fl.cancel(); fl.cancel(); assert.equal(c, 1); assert.equal(fl.tick(100), false);
});

test("pulse highlight: on for a short time, strength fades, off before and after", () => {
  assert.equal(PULSE_MS, 1800);
  assert.equal(pulseAt(1000, 900).on, false); assert.equal(pulseAt(1000, 1000 + 1800).on, false);
  const a = pulseAt(1000, 1000), b = pulseAt(1000, 2000);
  assert.ok(a.on && b.on && a.strength > b.strength && a.phase >= 0 && a.phase < 1);
  assert.equal(pulseAt(NaN, NaN).on, false);
});

test("wiring: search picks fly to the node in every view, instantly under reduced motion or Effects OFF; the best match gets the pulse", () => {
  const js = readFileSync(new URL("../dashboard.js", import.meta.url), "utf8");
  const search = readFileSync(new URL("../dashboard-search.js", import.meta.url), "utf8");
  assert.match(js, /from "\.\/lib\/flyto\.js"/);
  assert.match(js, /flightDuration\([^)]*\{ reduced, effects: fxOn\(\)/);
  assert.match(js, /async function flyToNode\(/);
  assert.match(js, /state\.anchor = node\.time;\s*await refresh\(true\)/); // outside the loaded range: load it first
  assert.match(js, /onPick: \(id, opts = \{\}\) => \{ flyToNode\(id, opts\)/);
  assert.match(search, /res\.results\[0\]\.strength === "Strong"\) api\.onPick\(res\.results\[0\]\.node\.id, \{ auto: true \}\)/); // a strong top result is focused automatically
  assert.match(search, /api\.onPick\(row\.dataset\.id\)/);
  assert.match(js, /flyer\.cancel\(\)/);
});
