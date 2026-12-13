import test from "node:test";
import assert from "node:assert/strict";
import { generateSamples } from "../lib/sample.js";
import { historyToNodes } from "../lib/importer.js";
import { isExcluded } from "../lib/exclude.js";

const NOW = new Date(2026, 11, 13, 15).getTime();
const DAY = 86400000;

test("samples: ~40, labelled, parents valid and older, 3-month spread, deterministic", () => {
  const s = generateSamples(NOW);
  assert.ok(s.length >= 38 && s.length <= 44, "count " + s.length);
  assert.ok(s.every((n) => n.sample === true && n.hasShot === false));
  assert.equal(new Set(s.map((n) => n.id)).size, s.length);
  const byId = new Map(s.map((n) => [n.id, n]));
  let withParent = 0;
  for (const n of s) {
    if (n.parentId) { withParent++; assert.ok(byId.has(n.parentId)); assert.ok(byId.get(n.parentId).time < n.time); }
    assert.ok(n.time < NOW);
    assert.equal(isExcluded(n.url), false, n.url);
    assert.match(new URL(n.url).hostname, /\.example$/);
  }
  assert.ok(withParent > 25);
  assert.ok(s.filter((n) => !n.parentId).length >= 5);
  const ages = s.map((n) => (NOW - n.time) / DAY);
  assert.ok(Math.max(...ages) > 80 && Math.max(...ages) < 95 && Math.min(...ages) < 8);
  const book = s.find((n) => /Glass Orchard/.test(n.title));
  assert.ok((NOW - book.time) / DAY > 55 && (NOW - book.time) / DAY < 66);
  assert.deepEqual(generateSamples(NOW), s);
});

const H = (url, daysAgo, title = "T") => ({ url, title, lastVisitTime: NOW - daysAgo * DAY });
test("import: flags, excludes, window, max, dedupe", () => {
  const items = [
    H("https://ok.example/a", 1, "A"), H("https://mail.google.com/x", 1), H("https://ok.example/old", 40),
    H("https://ok.example/b", 2, ""), H("chrome://settings", 1), H("https://secret.example/p", 1),
  ];
  const { nodes, skipped } = historyToNodes(items, [], { excludeUser: ["secret.example"], now: NOW });
  assert.deepEqual(nodes.map((n) => n.url).sort(), ["https://ok.example/a", "https://ok.example/b"]);
  assert.equal(skipped, 4);
  assert.ok(nodes.every((n) => n.imported === true && n.sample === false && !n.parentId && !n.snippet && !n.hasShot));
  assert.equal(nodes.find((n) => n.url.endsWith("/b")).title, "https://ok.example/b");
  assert.equal(historyToNodes(items, [], { now: NOW, max: 1 }).nodes.length, 1);
});
test("import: skips pages already recorded (same URL within 5 minutes) and re-import", () => {
  const items = [H("https://ok.example/a", 1)];
  const existing = [{ id: "real", url: "https://ok.example/a", time: items[0].lastVisitTime + 60000 }];
  assert.equal(historyToNodes(items, existing, { now: NOW }).nodes.length, 0);
  const far = [{ id: "real", url: "https://ok.example/a", time: items[0].lastVisitTime + 3600000 }];
  const first = historyToNodes(items, far, { now: NOW });
  assert.equal(first.nodes.length, 1);
  assert.equal(historyToNodes(items, [...far, ...first.nodes], { now: NOW }).nodes.length, 0);
});
