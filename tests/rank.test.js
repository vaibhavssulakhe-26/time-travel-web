import test from "node:test";
import assert from "node:assert/strict";
import { G, Q } from "./golden-fixture.js";
import { normalize, stem, tokens, queryTerms, buildIndex, rankKeyword, rankSearch, withNodeMap, highlightSegments, matchedWhere, scoreDoc, docFor } from "../lib/rank.js";

const P = (id, host, path, title, snippet, time = 1.7e12) => ({ id, url: `https://${host}${path}`, title, snippet, time });

test("normalise: case, Unicode forms and diacritics", () => {
  assert.equal(normalize("Café MÜNSTER"), "cafe munster");
  assert.equal(normalize("ﬁne"), "fine");              // compatibility ligature
  assert.equal(normalize("Ångström"), "angstrom");
  assert.equal(normalize(null), "");
  assert.deepEqual(tokens("Résumé: C++ & node.js v18"), ["resume", "c", "node", "js", "v18"]);
});

test("light stemming: plurals and -ing only; short words and ss/us/is endings are left alone", () => {
  const cases = { cats: "cat", boxes: "boxe", studies: "study", classes: "class", glass: "glass", bus: "bus", analysis: "analysis", running: "run", baking: "bak", walking: "walk", sing: "sing", ring: "ring", is: "is", data: "data" };
  for (const [a, b] of Object.entries(cases)) assert.equal(stem(a), b, a);
  assert.deepEqual(queryTerms("The books about Baking"), ["book", "bak"]); // "the" and "about" are filler
});

test("query terms: filler dropped (a query of only filler has no terms), duplicates removed", () => {
  assert.deepEqual(queryTerms("the history of the web"), ["history", "web"]);
  assert.deepEqual(queryTerms("how to"), []); // only filler: no terms, so nothing can match
  assert.deepEqual(queryTerms("python python"), ["python"]);
  assert.deepEqual(queryTerms("   "), []);
});

test("field weights: title beats domain beats URL path beats snippet (same single term)", () => {
  const nodes = [
    P("snip", "x1.example", "/a", "Unrelated one", "all about falcon here"),
    P("path", "x2.example", "/falcon", "Unrelated two", "nothing"),
    P("dom", "falcon.example", "/a", "Unrelated three", "nothing"),
    P("title", "x4.example", "/a", "Falcon facts", "nothing"),
  ];
  const r = rankKeyword(buildIndex(nodes), "falcon", { limit: 10 });
  assert.deepEqual(r.map((x) => x.node.id), ["title", "dom", "path", "snip"]);
});

test("exact beats prefix; a prefix still finds the page", () => {
  const nodes = [P("pre", "a.example", "/p", "Sourdoughs of the world", ""), P("ex", "b.example", "/p", "Sourdough basics", ""), P("other", "c.example", "/p", "Bread", "")];
  const r = rankKeyword(buildIndex(nodes), "sourdough");
  assert.equal(r[0].node.id, "ex");
  assert.ok(r.some((x) => x.node.id === "pre"));
  const p = rankKeyword(buildIndex(nodes), "sourd"); // a prefix of the word
  assert.ok(p.length === 2 && p.every((x) => x.node.id !== "other"));
});

test("AND first: pages with every term come before pages with some; partial matches only fill when fewer than 3 AND hits", () => {
  const nodes = [P("both", "a.example", "/", "Lake forecast", ""), P("lake", "b.example", "/", "Lake walk", "lake lake lake"), P("fc", "c.example", "/", "Forecast", "forecast forecast")];
  const r = rankKeyword(buildIndex(nodes), "lake forecast", { limit: 10 });
  assert.equal(r[0].node.id, "both"); assert.equal(r[0].tier, "all");
  assert.deepEqual(r.slice(1).map((x) => x.tier), ["partial", "partial"]);
  // with 3 or more AND hits, partials are not shown at all
  const many = [...Array(3)].map((_, i) => P("m" + i, "a.example", "/", "lake forecast " + i, "")).concat([P("p", "b.example", "/", "lake only", "")]);
  const r2 = rankKeyword(buildIndex(many), "lake forecast", { limit: 10 });
  assert.equal(r2.length, 3); assert.ok(r2.every((x) => x.tier === "all"));
});

test("exact phrase in the title is boosted over the same words apart", () => {
  const nodes = [P("apart", "a.example", "/", "Dense loaf: why is my crumb tight", ""), P("phrase", "b.example", "/", "Fixing a dense crumb", "")];
  const r = rankKeyword(buildIndex(nodes), "dense crumb");
  assert.equal(r[0].node.id, "phrase");
});

test("recency is only a tie-breaker, never a ranking signal", () => {
  const old = P("old", "a.example", "/", "Heron notes", "", 1e12), fresh = P("fresh", "b.example", "/", "Heron notes", "", 2e12);
  assert.equal(rankKeyword(buildIndex([old, fresh]), "heron")[0].node.id, "fresh"); // identical text: newest wins the tie
  const strong = P("strong", "c.example", "/", "Heron heron guide", "", 1e11), weak = P("weak", "d.example", "/", "Other", "heron", 3e12);
  assert.equal(rankKeyword(buildIndex([weak, strong]), "heron")[0].node.id, "strong"); // better match beats newer page
});

test("no matches and empty queries return nothing; typos are not auto-corrected", () => {
  const idx = buildIndex([P("a", "a.example", "/", "Sourdough starter", "")]);
  assert.deepEqual(rankKeyword(idx, ""), []);
  assert.deepEqual(rankKeyword(idx, "zzzz"), []);
  assert.deepEqual(rankKeyword(idx, "sourdogh"), []);                       // left unfixed
  assert.equal(rankKeyword(idx, "sourdogh starter")[0].tier, "partial");    // but the right word still finds it, flagged partial
});

test("embeddings re-rank only inside the top keyword hits; they never hide or demote an exact hit below non-hits", () => {
  const nodes = [P("a", "x.example", "/", "Alpine hut booking", ""), P("b", "y.example", "/", "Hut booking tips", ""), P("sem", "z.example", "/", "Mountain lodge reservations", "")];
  const index = withNodeMap(buildIndex(nodes));
  const vectors = new Map([["a", [0, 1]], ["b", [1, 0]], ["sem", [1, 0]]]);
  const queryVec = [1, 0]; // b and sem look closest to the query by meaning
  const r = rankSearch({ index, vectors, queryVec, query: "hut booking", limit: 3 });
  const ids = r.map((x) => x.node.id);
  assert.ok(ids.indexOf("a") < ids.indexOf("sem") && ids.indexOf("b") < ids.indexOf("sem"), "keyword hits stay above the meaning-only page: " + ids);
  assert.ok(ids.includes("a") && ids.includes("b"));
  // without vectors (no Ollama) the result is the plain keyword ranking
  const k = rankSearch({ index, vectors: null, queryVec: null, query: "hut booking", limit: 3 });
  assert.deepEqual(k.map((x) => x.node.id), rankKeyword(index, "hut booking", { limit: 3 }).map((x) => x.node.id));
  assert.ok(k.every((x) => x.score >= 0 && x.score <= 1));
  // nothing matches by keyword: the meaning search still works
  const s = rankSearch({ index, vectors, queryVec, query: "xyzzy", limit: 3 });
  assert.ok(s.length > 0 && s[0].tier === "semantic");
});

test("highlighting marks the matched words (exact and prefix, diacritics ignored) without changing the text", () => {
  const segs = highlightSegments("Café Münster: opening hours", queryTerms("cafe munster"));
  assert.equal(segs.map((s) => s.text).join(""), "Café Münster: opening hours");
  assert.deepEqual(segs.filter((s) => s.hit).map((s) => s.text), ["Café", "Münster"]);
  assert.deepEqual(highlightSegments("Sourdough starters", queryTerms("sourd")).filter((s) => s.hit).map((s) => s.text), ["Sourdough"]);
  assert.deepEqual(highlightSegments("nothing here", ["zzz"]), [{ text: "nothing here", hit: false }]);
  assert.deepEqual(highlightSegments("", ["a"]), [{ text: "", hit: false }]);
  assert.equal(matchedWhere({ title: ["a"], snippet: ["a"], path: ["a"] }), "title, URL, snippet");
});

// ---------------- golden fixture: ~30 pages, ~18 queries of 1-3 words, each with the expected page
test("golden fixture: measured top-1 and top-3 hit rate on THIS fixture only (not a general accuracy claim)", () => {
  const index = buildIndex(G);
  let top1 = 0, top3 = 0;
  const misses = [];
  for (const [q, want] of Q) {
    const ids = rankKeyword(index, q, { limit: 3 }).map((r) => r.node.id);
    if (ids[0] === want) top1++;
    if (ids.includes(want)) top3++; else misses.push(`${q} -> ${ids.join(",")}`);
    if (ids[0] !== want) console.log(`# top-1 miss: "${q}" expected ${want}, got ${ids.join(",")}`);
  }
  console.log(`# golden fixture: ${G.length} pages, ${Q.length} queries: top-1 ${top1}/${Q.length}, top-3 ${top3}/${Q.length}`);
  assert.ok(top3 === Q.length, "every expected page is in the top 3: " + misses.join(" | "));
  assert.ok(top1 / Q.length >= 0.85, `top-1 ${top1}/${Q.length}`);
});

test("hard cases: same words on different pages, same domain with many pages, ambiguous word", () => {
  const index = buildIndex(G);
  const first = (q) => rankKeyword(index, q, { limit: 5 }).map((r) => r.node.id);
  assert.equal(first("python decorators")[0], "py-dec");
  assert.equal(first("python snake")[0], "snake");
  assert.ok(first("python").slice(0, 3).includes("snake") && first("python").slice(0, 3).includes("py-dec"));
  assert.equal(first("devnotes docker")[0], "docker");
  assert.equal(first("sourdough")[0] !== undefined, true);
  assert.ok(first("lake ridge").slice(0, 2).sort().join() === ["lake-fc", "lake-route"].join());
});

test("50,000 pages: building the index and one query finish in a few seconds (Node timing only, not drawing)", () => {
  const words = ["alpha", "bravo", "charlie", "delta", "echo", "foxtrot", "golf", "hotel", "india", "juliet"];
  const nodes = Array.from({ length: 50000 }, (_, i) => P("n" + i, `site${i % 200}.example`, `/p/${i}`, `${words[i % 10]} ${words[(i * 7) % 10]} notes ${i}`, `${words[(i * 3) % 10]} text about ${words[i % 10]} number ${i}`, 1e12 + i));
  let t = performance.now();
  const index = buildIndex(nodes);
  const build = performance.now() - t;
  t = performance.now();
  const r = rankKeyword(index, "alpha bravo", { limit: 5 });
  const q = performance.now() - t;
  console.log(`# perf rank index build 50k: ${build.toFixed(0)} ms, one query: ${q.toFixed(0)} ms`);
  assert.equal(r.length, 5);
  assert.ok(build < 8000 && q < 2000);
});
