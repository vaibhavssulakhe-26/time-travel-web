import test from "node:test";
import assert from "node:assert/strict";
import { parseTime } from "../lib/timeparse.js";

const NOW = new Date(2026, 11, 13, 15, 0); // 13 Dec 2026, local
const at = (y, m, d, h = 12) => new Date(y, m, d, h).getTime();
const inR = (r, t) => t >= r.start && t <= r.end;

test("no time phrase: no range, text kept", () => {
  const p = parseTime("that book about orchards", NOW);
  assert.equal(p.range, null);
  assert.equal(p.rest, "that book about orchards");
});
test("two months ago -> October (+-7 days), rest keeps other words", () => {
  const p = parseTime("that book I looked at two months ago", NOW);
  assert.ok(p.range);
  assert.equal(p.rest, "that book I looked at");
  assert.ok(inR(p.range, at(2026, 9, 15)));
  assert.ok(inR(p.range, at(2026, 8, 28)));
  assert.ok(!inR(p.range, at(2026, 7, 1)));
  assert.ok(!inR(p.range, at(2026, 11, 1)));
});
test("word numbers up to twelve and digits", () => {
  assert.ok(parseTime("x twelve months ago", NOW).range);
  assert.ok(inR(parseTime("x 3 weeks ago", NOW).range, at(2026, 10, 22)));
  assert.ok(inR(parseTime("x five days ago", NOW).range, at(2026, 11, 8)));
  assert.ok(inR(parseTime("a week ago", NOW).range, at(2026, 11, 6)));
  assert.equal(parseTime("x two months ago", NOW).rest, "x");
});
test("today / yesterday / this morning", () => {
  assert.ok(inR(parseTime("recipe today", NOW).range, at(2026, 11, 13, 9)));
  assert.ok(!inR(parseTime("recipe today", NOW).range, at(2026, 11, 12, 9)));
  assert.ok(inR(parseTime("yesterday news", NOW).range, at(2026, 11, 12, 22)));
  const m = parseTime("this morning", NOW).range;
  assert.ok(inR(m, at(2026, 11, 13, 8)));
  assert.ok(!inR(m, at(2026, 11, 13, 13)));
});
test("last week / last month / last year", () => {
  const w = parseTime("last week", NOW).range; // Mon 30 Nov - Sun 6 Dec
  assert.ok(inR(w, at(2026, 11, 2)));
  assert.ok(!inR(w, at(2026, 11, 8)));
  const m = parseTime("pasta last month", NOW).range;
  assert.ok(inR(m, at(2026, 10, 15)));
  assert.ok(!inR(m, at(2026, 11, 1)));
  const y = parseTime("last year", NOW).range;
  assert.ok(inR(y, at(2025, 5, 1)));
  assert.ok(!inR(y, at(2026, 0, 2)));
});
test("in <Month>: past occurrence, explicit year", () => {
  const o = parseTime("hiking in October", NOW).range;
  assert.ok(inR(o, at(2026, 9, 20)));
  assert.equal(parseTime("hiking in October", NOW).rest, "hiking");
  const f = parseTime("taxes in February", NOW).range; // future month -> last year? Feb < Dec so this year
  assert.ok(inR(f, at(2026, 1, 10)));
  const j = parseTime("trip in june 2024", NOW).range;
  assert.ok(inR(j, at(2024, 5, 10)));
  const future = parseTime("x in December", new Date(2026, 5, 1)).range; // December is ahead of June
  assert.ok(inR(future, at(2025, 11, 5)));
});
test("empty input", () => {
  assert.deepEqual(parseTime("", NOW), { range: null, label: null, rest: "" });
});
