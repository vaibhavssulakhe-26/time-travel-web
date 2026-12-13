import test from "node:test";
import assert from "node:assert/strict";
import { generateSamples } from "../lib/sample.js";
import { parseTime } from "../lib/timeparse.js";
import { rankHybrid, rankByTime, inRange, tokenize, searchMode, scoreLabel } from "../lib/search.js";

const QUERY = "the book I looked at two months ago";

// The keyword + time path (what runs when AI is unavailable) must find the sample book page.
function keywordTimePath(now) {
  const nodes = generateSamples(now.getTime());
  const parsed = parseTime(QUERY, now);
  const cand = nodes.filter((n) => inRange(n, parsed.range));
  return { parsed, results: rankHybrid({ nodes: cand, vectors: null, queryVec: null, query: parsed.rest, limit: 5 }) };
}

test("headline query returns the sample book in the top 3 (today)", () => {
  const { parsed, results } = keywordTimePath(new Date());
  assert.ok(parsed.range, "two months ago must parse to a range");
  const top3 = results.slice(0, 3).map((r) => r.node.id);
  assert.ok(top3.includes("sample-0-0"), `top3 was ${top3.join(",")}`);
  assert.ok(results[0].node.sample === true);
});

test("headline query works for every day of a year (dates are relative to load time)", () => {
  const start = new Date(2026, 0, 1, 12).getTime();
  for (let d = 0; d < 366; d++) {
    const now = new Date(start + d * 86400000);
    const { results } = keywordTimePath(now);
    const top3 = results.slice(0, 3).map((r) => r.node.id);
    assert.ok(top3.includes("sample-0-0"), `${now.toDateString()}: top3 ${top3.join(",")}`);
  }
});

test("sample data is always labelled SAMPLE and its dates move with 'now'", () => {
  const a = generateSamples(Date.UTC(2026, 5, 1)), b = generateSamples(Date.UTC(2027, 5, 1));
  assert.ok(a.every((n) => n.sample === true));
  assert.ok(b[0].time - a[0].time > 300 * 86400000);
  assert.ok(generateSamples(Date.now()).some((n) => /book/i.test(n.title)));
});

test("search chip and score label wording", () => {
  assert.equal(searchMode({ queryVec: [1], hasWords: true }), "AI");
  assert.equal(searchMode({ queryVec: null, hasWords: true }), "Keyword");
  assert.equal(searchMode({ queryVec: null, hasWords: false }), "Time");
  assert.equal(scoreLabel(0.5), "relevance (relative) 50%");
  assert.equal(scoreLabel(null), "in time range");
  assert.ok(!/accura/i.test(scoreLabel(0.9)));
});

test("empty and time-only paths return nothing/newest without errors", () => {
  assert.deepEqual(rankHybrid({ nodes: [], vectors: null, queryVec: null, query: "x" }), []);
  assert.equal(rankByTime([]).length, 0);
  assert.equal(tokenize("the book I looked at").join(","), "book");
});
