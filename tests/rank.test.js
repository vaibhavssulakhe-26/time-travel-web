import test from "node:test";
import assert from "node:assert/strict";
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
  assert.deepEqual(queryTerms("The books about Baking"), ["book", "about", "bak"]); // "the" is a stopword, the rest is kept
});

test("query terms: stopwords dropped, kept when the query is only stopwords, duplicates removed", () => {
  assert.deepEqual(queryTerms("the history of the web"), ["history", "web"]);
  assert.deepEqual(queryTerms("how to"), ["how", "to"]);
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
const G = [
  P("sd-start", "breadclub.example", "/guides/sourdough-starter", "How to build a sourdough starter in 7 days", "Feed equal weights of flour and water daily. Bubbles and a sweet sour smell mean it is alive."),
  P("sd-dense", "breadclub.example", "/troubleshooting/dense-crumb", "Why is my sourdough dense? Troubleshooting guide", "Under-proofing, a weak starter or too little water are the usual causes of a dense crumb."),
  P("loaf", "breadclub.example", "/recipes/country-loaf", "Beginner country loaf recipe", "500 g flour, 375 g water, 100 g sourdough starter, 10 g salt. Bake in a covered pot."),
  P("dutch", "kitchenwise.example", "/equipment/dutch-oven", "Do you need a Dutch oven for bread?", "A heavy lidded pot traps steam for a crisp crust."),
  P("bread-machine", "kitchenwise.example", "/reviews/bread-machine", "Bread machine reviews 2026", "We tested six machines for loaf shape, noise and crust settings."),
  P("lake-route", "trailmaps.example", "/routes/lake-ridge-3-day", "Lake Ridge 3-day circular route", "A 46 km circular walk over three days with two hut stays."),
  P("lake-fc", "weatherdesk.example", "/forecast/lake-ridge", "Lake Ridge 7-day mountain forecast", "Cold nights, showers likely on Thursday, clear on the ridge by Saturday."),
  P("hut", "huts.example", "/hut/north-col", "North Col Hut: availability and prices", "Dormitory beds from 32 per night. Booking opens 60 days ahead."),
  P("boots", "gearlab.example", "/reviews/trail-boots-2026", "Best trail boots tested: 2026 roundup", "We tested nine pairs over 120 km. The mid-weight leather pair won for grip."),
  P("pack", "gearlab.example", "/guides/packing-list", "Three-day hiking packing list", "Base layer, rain shell, headtorch, first aid kit. Boots should be broken in."),
  P("laptops", "pricewatch.example", "/compare/ultralight-vs-workhorse", "Ultralight 14 vs Workhorse 15: price comparison", "Ultralight 14 from 1,149; Workhorse 15 from 999 with 16 GB."),
  P("linux", "forumtalk.example", "/t/linux-support-laptops", "Which laptops run Linux well?", "Owners report suspend and webcam work out of the box."),
  P("idb", "devnotes.example", "/idb/transactions-explained", "IndexedDB transactions explained", "A transaction auto-commits when no requests are pending."),
  P("sw", "devnotes.example", "/extensions/service-worker-lifecycle", "Extension service workers: lifecycle and idle timeout", "Workers stop after about 30 seconds idle."),
  P("session", "devnotes.example", "/extensions/storage-session", "chrome.storage.session explained", "In-memory storage cleared when the browser closes."),
  P("docker", "devnotes.example", "/tools/docker-compose", "Docker compose tutorial for local development", "Define services in one file and start them together."),
  P("cosine", "codeforum.example", "/q/cosine-similarity-js", "Cosine similarity in plain JavaScript", "Dot product divided by the product of the vector lengths."),
  P("offscreen", "codeforum.example", "/q/canvas-offscreen-jpeg", "How do I downscale an image in a worker with OffscreenCanvas?", "Decode with createImageBitmap and draw into an OffscreenCanvas."),
  P("py-venv", "pydocs.example", "/tutorial/venv", "Python virtual environments", "Create an isolated environment for each project."),
  P("py-dec", "pydocs.example", "/tutorial/decorators", "Python decorators explained", "A decorator wraps a function to add behaviour."),
  P("snake", "reptiles.example", "/care/python-snake", "Python snake care guide", "Enclosure size, heat and feeding for a pet python."),
  P("closures", "jsguide.example", "/closures", "JavaScript closures", "A closure keeps access to its outer scope."),
  P("cafe", "cafemunster.example", "/hours", "Café Münster: opening hours", "Open every day from eight until late."),
  P("passport", "passportdesk.example", "/renew/steps", "Renewing a passport: step by step", "Send two photos and the old passport."),
  P("beds", "gardenpatch.example", "/plan/raised-beds", "Planning raised beds for a small garden", "Beds 1.2 m wide are easy to reach."),
  P("slugs", "gardenpatch.example", "/pests/slugs", "Keeping slugs off young plants", "Copper tape and beer traps help."),
  P("mar-plan", "marathonprep.example", "/plan/16-week", "A 16-week marathon plan for first-timers", "Three runs a week plus one long run."),
  P("mar-pace", "marathonprep.example", "/pace/calculator", "Marathon pace calculator", "Enter a target time to get splits per kilometre."),
  P("photo", "photoschool.example", "/basics/exposure-triangle", "The exposure triangle explained", "Aperture, shutter speed and ISO trade off."),
  P("guitar", "guitarlab.example", "/start/first-chords", "Your first five guitar chords", "Em, Am, C, G and D cover hundreds of songs."),
];
const Q = [
  ["sourdough starter", "sd-start"], ["dense crumb", "sd-dense"], ["dutch oven", "dutch"], ["lake ridge forecast", "lake-fc"],
  ["north col hut", "hut"], ["boots", "boots"], ["linux laptops", "linux"], ["indexeddb transactions", "idb"], ["service worker", "sw"],
  ["cosine", "cosine"], ["cafe munster", "cafe"], ["python decorators", "py-dec"], ["python snake", "snake"], ["marathon pace", "mar-pace"],
  ["bread machine", "bread-machine"], ["devnotes docker", "docker"], ["closures", "closures"],
  ["sourdogh starter", "sd-start"],   // typo left unfixed: the right word still finds it
  ["pythn decorators", "py-dec"],     // typo left unfixed
];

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
