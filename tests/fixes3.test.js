import test from "node:test";
import assert from "node:assert/strict";
import { sideFade, SIDE_FADE } from "../lib/ribbon.js";
import { forkIndexes, hookStrength, HOOK_NEAR, HOOK_FAINT } from "../lib/hooks.js";
import { tileSpec, tileGradient } from "../lib/tile.js";

test("side fade: 6% of the width, fully erased at the edge, untouched inside, never increasing", () => {
  const f = sideFade(1600);
  assert.equal(SIDE_FADE, 0.06);
  assert.equal(f.width, 96);
  assert.deepEqual([f.stops[0][1], f.stops.at(-1)[1]], [1, 0]);
  for (let i = 1; i < f.stops.length; i++) assert.ok(f.stops[i][1] <= f.stops[i - 1][1] && f.stops[i][0] > f.stops[i - 1][0]);
  assert.ok(f.stops.some(([, a]) => a > 0.05 && a < 0.95), "eased, not a step");
  assert.equal(sideFade(0).width, 0);
});

const mk = (n, forkAt = []) => Array.from({ length: n }, (_, i) => ({ id: "n" + i, parentId: i ? "n" + (i - 1) : null }))
  .map((x, i, arr) => { if (forkAt.includes(i) && i + 2 < n) arr[i + 2] = { ...arr[i + 2], parentId: "n" + i }; return x; });

test("hooks: full within 8 positions of the focus, faint beyond", () => {
  const f = new Set();
  assert.equal(hookStrength({ a: 10, b: 11, focusIdx: 10, forks: f }), 1);
  assert.equal(hookStrength({ a: 17, b: 18, focusIdx: 10, forks: f }), 1); // parent end is 7 away
  assert.equal(hookStrength({ a: 18, b: 19, focusIdx: 10, forks: f }), 1); // exactly 8 away
  assert.equal(hookStrength({ a: 19, b: 20, focusIdx: 10, forks: f }), HOOK_FAINT);
  assert.equal(hookStrength({ a: 0, b: 1, focusIdx: 50, forks: f }), HOOK_FAINT);
  assert.equal(HOOK_NEAR, 8);
  assert.ok(HOOK_FAINT > 0 && HOOK_FAINT < 0.3);
});
test("hooks: fork nodes always keep full strength", () => {
  const nodes = mk(30, [5]);
  const forks = forkIndexes(nodes);
  assert.deepEqual([...forks], [5]);
  assert.equal(hookStrength({ a: 5, b: 6, focusIdx: 29, forks }), 1);
  assert.equal(hookStrength({ a: 5, b: 7, focusIdx: 29, forks }), 1);
  assert.equal(hookStrength({ a: 8, b: 9, focusIdx: 29, forks }), HOOK_FAINT);
  assert.equal(forkIndexes([]).size, 0);
});
test("placeholder tile: letter and host, a masked page leaks nothing", () => {
  const t = tileSpec("https://www.bookshop.example/x");
  assert.deepEqual([t.letter, t.host], ["B", "bookshop.example"]);
  assert.match(tileGradient(t), /^linear-gradient\(135deg, hsl\(\d+ 55% 34%\), hsl\(\d+ 60% 18%\)\)$/);
  const m = tileSpec("hidden://abc-123");
  assert.deepEqual([m.letter, m.host], ["?", "hidden"]);
  assert.equal(tileSpec("garbage").letter, "#");
});
