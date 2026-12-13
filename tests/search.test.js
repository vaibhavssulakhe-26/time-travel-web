import test from "node:test";
import assert from "node:assert/strict";
import { cosine, keywordScore, tokenize, buildEmbedText, rankHybrid, rankByTime, inRange, vectorsForKey, EMBED_MAX_CHARS } from "../lib/search.js";

const N = (id, title, snippet = "", url = "https://x.example/" + id, time = 1) => ({ id, title, snippet, url, time });

test("cosine", () => {
  assert.equal(cosine([1, 0], [1, 0]), 1);
  assert.equal(cosine([1, 0], [0, 1]), 0);
  assert.ok(Math.abs(cosine([1, 1], [2, 2]) - 1) < 1e-9);
  assert.equal(cosine([0, 0], [1, 1]), 0);
  assert.equal(cosine([1], [1, 2]), 0);
  assert.equal(cosine(null, [1]), 0);
  assert.ok(Math.abs(cosine(Float32Array.from([1, 2]), Float32Array.from([-1, -2])) + 1) < 1e-6);
});
test("tokenize drops stopwords and short tokens", () => {
  assert.deepEqual(tokenize("The book I looked at, a Glass-Orchard!"), ["book", "glass", "orchard"]);
});
test("keywordScore weights title > url > snippet and averages terms", () => {
  const n = N("1", "Glass Orchard novel", "quiet island", "https://bookshop.example/orchard");
  assert.ok(keywordScore("orchard", n) > keywordScore("island", n));
  assert.equal(keywordScore("zebra", n), 0);
  assert.equal(keywordScore("", n), 0);
  assert.ok(keywordScore("orchard zebra", n) < keywordScore("orchard", n));
  assert.ok(keywordScore("orchard", n) <= 1);
});
test("buildEmbedText = title + domain + snippet, truncated", () => {
  const t = buildEmbedText({ title: "T", url: "https://www.a.example/p", snippet: "S" });
  assert.equal(t, "T\na.example\nS");
  assert.equal(buildEmbedText({ title: "T", url: "https://a.example", snippet: "x".repeat(5000) }).length, EMBED_MAX_CHARS);
  assert.equal(buildEmbedText({ title: "T", url: "not a url" }), "T");
});
test("rankHybrid: semantic + keyword, keyword-only fallback, no-hit dropped", () => {
  const nodes = [N("a", "Cooking pasta"), N("b", "Glass Orchard novel"), N("c", "Unrelated")];
  const vectors = new Map([["a", [0, 1]], ["b", [1, 0]], ["c", [0.5, 0.5]]]);
  const r = rankHybrid({ nodes, vectors, queryVec: [1, 0], query: "orchard book", limit: 5 });
  assert.equal(r[0].node.id, "b");
  assert.equal(r.length, 3);
  const kw = rankHybrid({ nodes, vectors: null, queryVec: null, query: "orchard", limit: 5 });
  assert.deepEqual(kw.map((x) => x.node.id), ["b"]);
  assert.equal(kw[0].semantic, null);
  assert.equal(rankHybrid({ nodes, vectors, queryVec: [1, 0], query: "q", limit: 2 }).length, 2);
});
test("rankByTime and inRange", () => {
  const nodes = [N("a", "a", "", "u", 1), N("b", "b", "", "u", 3), N("c", "c", "", "u", 2)];
  assert.deepEqual(rankByTime(nodes, 2).map((r) => r.node.id), ["b", "c"]);
  assert.equal(inRange(nodes[0], { start: 2, end: 3 }), false);
  assert.equal(inRange(nodes[1], { start: 2, end: 3 }), true);
  assert.equal(inRange(nodes[0], null), true);
});
test("vectorsForKey never mixes providers or models", () => {
  const recs = [
    { nodeId: "a", vec: [1], provider: "ollama", model: "nomic-embed-text" },
    { nodeId: "b", vec: [2], provider: "api:https://p.example/v1", model: "m1" },
    { nodeId: "c", vec: [3], provider: "api:https://p.example/v1", model: "m2" },
  ];
  assert.deepEqual([...vectorsForKey(recs, "ollama|nomic-embed-text").keys()], ["a"]);
  assert.deepEqual([...vectorsForKey(recs, "api:https://p.example/v1|m1").keys()], ["b"]);
  assert.equal(vectorsForKey(recs, "api:https://p.example/v1|m3").size, 0);
});
