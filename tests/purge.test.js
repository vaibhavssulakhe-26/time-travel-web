import test from "node:test";
import assert from "node:assert/strict";
import { defaultCutoff, toInputValue, parseLocalInput, planPurge, previewText, canConfirm } from "../lib/purge.js";
import { planDelete } from "../lib/delete.js";

const N = (id, time, parentId = null, extra = {}) => ({ id, time, parentId, url: "https://a.example/" + id, title: id, sample: false, ...extra });

test("default cutoff is today 12:00 local; input round-trips in local time", () => {
  const now = new Date(2026, 5, 15, 17, 45).getTime();
  const c = defaultCutoff(now);
  const d = new Date(c);
  assert.deepEqual([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes()], [2026, 5, 15, 12, 0]);
  assert.equal(toInputValue(c), "2026-06-15T12:00");
  assert.equal(parseLocalInput("2026-06-15T12:00"), c);
  assert.equal(parseLocalInput("2026-06-15T12:00:30"), c + 30000);
});
test("bad input is rejected, not guessed", () => {
  for (const v of ["", "tomorrow", "2026-02-31T10:00", "2026-13-01T10:00", null, undefined]) assert.equal(parseLocalInput(v), null, String(v));
  assert.equal(planPurge([N("a", 1)], null).removeIds.length, 0);
  assert.equal(planPurge([N("a", 1)], NaN).removeIds.length, 0);
});
test("strictly before the cutoff: a page exactly at the cutoff is kept", () => {
  const p = planPurge([N("a", 99), N("b", 100), N("c", 101)], 100);
  assert.deepEqual(p.removeIds, ["a"]);
  assert.equal(p.preview.remaining, 2);
});
test("sample data is kept unless included; real pages are removed either way", () => {
  const nodes = [N("m", 1), N("s", 2, null, { sample: true }), N("m2", 500)];
  assert.deepEqual(planPurge(nodes, 100).removeIds, ["m"]);
  assert.deepEqual(planPurge(nodes, 100, { includeSample: true }).removeIds.sort(), ["m", "s"]);
});
test("children are re-attached to the nearest surviving ancestor", () => {
  // root(old) > a(old) > b(new) > c(old) > d(new)
  const nodes = [N("root", 1), N("a", 2, "root"), N("b", 200, "a"), N("c", 3, "b"), N("d", 300, "c")];
  const p = planPurge(nodes, 100);
  assert.deepEqual(p.removeIds.sort(), ["a", "c", "root"]);
  assert.deepEqual(p.patches.sort((x, y) => x.id.localeCompare(y.id)), [{ id: "b", parentId: null }, { id: "d", parentId: "b" }]);
});
test("a survivor under a removed sample-free chain keeps a surviving grandparent", () => {
  const nodes = [N("keep", 500), N("gone", 1, "keep"), N("kid", 600, "gone")];
  assert.deepEqual(planPurge(nodes, 100).patches, [{ id: "kid", parentId: "keep" }]);
});
test("cycles and missing parents end safely", () => {
  const nodes = [N("x", 1, "y"), N("y", 2, "x"), N("z", 500, "x"), N("orphan", 600, "nowhere"), N("loopKeep", 700, "loopKeep2"), N("loopKeep2", 710, "loopKeep")];
  const p = planPurge(nodes, 100);
  assert.deepEqual(p.removeIds.sort(), ["x", "y"]);
  assert.deepEqual(p.patches, [{ id: "z", parentId: null }]); // x's chain cycles back: no survivor
  assert.ok(!p.patches.some((q) => q.id === "orphan" || q.id.startsWith("loopKeep")));
});
test("matches the existing single-node delete planning", () => {
  const nodes = [N("a", 1), N("b", 200, "a"), N("c", 300, "b")];
  const mine = planPurge(nodes, 100);
  const theirs = planDelete(nodes, "a");
  assert.deepEqual(mine.patches, theirs.patches);
});
test("preview counts shots and vectors only for removed pages, with oldest/newest", () => {
  const nodes = [N("a", 10), N("b", 20), N("c", 500)];
  const p = planPurge(nodes, 100, { shotIds: new Set(["a", "c"]), vectorIds: new Set(["a", "b", "c"]) });
  assert.deepEqual(p.preview, { pages: 2, screenshots: 1, vectors: 2, oldest: 10, newest: 20, remaining: 1 });
  assert.match(previewText(p.preview, String), /Would delete 2 pages, 1 screenshot and 2 search vectors\./);
  assert.match(previewText(planPurge(nodes, 1).preview), /Nothing to delete/);
});
test("confirm needs the exact word and something to delete", () => {
  const pv = { pages: 2 };
  assert.equal(canConfirm("DELETE", pv), true);
  assert.equal(canConfirm("delete", pv), false);
  assert.equal(canConfirm("DELETE", { pages: 0 }), false);
  assert.equal(canConfirm("DELETE", null), false);
});
test("time zones: the plan uses epoch ms only", () => {
  const cutoff = Date.UTC(2026, 0, 1, 12, 0);
  const nodes = [N("a", cutoff - 1), N("b", cutoff), N("c", cutoff + 1)];
  assert.deepEqual(planPurge(nodes, cutoff).removeIds, ["a"]);
});
