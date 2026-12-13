import test from "node:test";
import assert from "node:assert/strict";
import { wordDiff } from "../lib/worddiff.js";

test("identical text has nothing highlighted", () => {
  const d = wordDiff("The quick brown fox", "the quick, brown fox!");
  assert.equal(d.changedA + d.changedB, 0);
});
test("different words are highlighted on the side they appear in", () => {
  const d = wordDiff("cold nights and showers likely", "cold nights and clear skies likely");
  assert.deepEqual(d.a.filter((s) => s.changed).map((s) => s.text), ["showers"]);
  assert.deepEqual(d.b.filter((s) => s.changed).map((s) => s.text), ["clear skies"]);
});
test("empty and one-sided input, and large input stays bounded", () => {
  assert.equal(wordDiff("", "").a.length, 0);
  const d = wordDiff("", "only here");
  assert.equal(d.changedB, 2);
  const big = ("w ".repeat(5000)).trim();
  const t0 = Date.now();
  wordDiff(big, big + " x");
  assert.ok(Date.now() - t0 < 1500);
});
