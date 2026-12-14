import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { understandQuery, parseDate, searchHonest, classify, strengthText } from "../lib/query.js";
import { queryTerms, highlightSegments } from "../lib/rank.js";
import { FILLER } from "../lib/stopwords.js";
import { G, Q } from "./golden-fixture.js";

const NOW = new Date(2026, 11, 14, 12, 0, 0);   // Monday 14 December 2026 (the injected "today")
const D = (y, m, d, h = 10) => new Date(y, m, d, h).getTime();
const page = (id, host, path, title, snippet, time) => ({ id, url: `https://${host}${path}`, title, snippet, time, parentId: null });
const src = (f) => readFileSync(new URL("../" + f, import.meta.url), "utf8");
const inside = (r, t) => r && t >= r.start && t <= r.end;

// ---------------- stopwords and filler
test("filler and intent words are never terms; every word of the spec list is removed", () => {
  for (const w of ["a", "an", "the", "i", "my", "me", "about", "this", "that", "of", "in", "on", "for", "to", "and", "is", "was", "it", "searched", "search", "looked", "look", "visited", "opened", "saw", "read", "find", "show"]) assert.ok(FILLER.has(w), w);
  assert.deepEqual(queryTerms("i searched about a dog this month").sort(), ["dog", "month"].sort()); // "month" stays here: the DATE is removed by understandQuery, not by the ranker
  const u = understandQuery("i searched about a dog this month", NOW);
  assert.deepEqual(u.terms, ["dog"]);
  assert.deepEqual(u.removed.sort(), ["a", "about", "i", "searched"].sort());
  assert.equal(u.contentText, "dog");
  assert.deepEqual(understandQuery("the book that I read", NOW).terms, ["book"]);
  assert.deepEqual(understandQuery("show me my sourdough starter", NOW).terms, ["sourdough", "starter"]);
  assert.deepEqual(understandQuery("web development", NOW).terms, ["web", "development"].map((t) => (t === "development" ? "development" : t)));
});

test("a query with no content terms asks for a topic instead of returning random pages", () => {
  for (const q of ["about this", "i searched", "what was that", "   ", "the a an"]) {
    const u = understandQuery(q, NOW); assert.equal(u.needsTopic, true, q); assert.deepEqual(u.terms, []);
    const r = searchHonest({ nodes: [page("a", "x.example", "/", "About this", "this about", D(2026, 11, 3))], query: q, now: NOW });
    assert.equal(r.status, "topic"); assert.deepEqual(r.results, []);
  }
  assert.equal(understandQuery("what I read yesterday", NOW).needsTopic, false); // a date alone is a valid time query
  assert.equal(understandQuery("what I read yesterday", NOW).timeOnly, true);
});

// ---------------- date phrases
test("date parser: every phrase gives a range, the phrase is removed from the terms, no phrase = All time", () => {
  const cases = [
    ["dog today", D(2026, 11, 14, 9), D(2026, 11, 13, 9), "today"],
    ["dog yesterday", D(2026, 11, 13, 9), D(2026, 11, 14, 9), "yesterday"],
    ["dog this week", D(2026, 11, 16), D(2026, 11, 13), "this week"],
    ["dog last week", D(2026, 11, 9), D(2026, 11, 14), "last week"],
    ["dog this month", D(2026, 11, 1, 0), D(2026, 10, 30), "this month"],
    ["dog last month", D(2026, 10, 20), D(2026, 11, 2), "last month"],
    ["dog this year", D(2026, 0, 5), D(2025, 11, 31), "this year"],
    ["dog last year", D(2025, 6, 1), D(2026, 0, 2), "last year"],
    ["dog 3 days ago", D(2026, 11, 11), D(2026, 10, 1), "3 days ago"],
    ["dog 2 weeks ago", D(2026, 11, 1), D(2026, 9, 1), "2 weeks ago"],
    ["dog two months ago", D(2026, 9, 15), D(2026, 11, 14), "2 months ago"],
  ];
  for (const [q, inT, outT, name] of cases) {
    const u = understandQuery(q, NOW);
    assert.ok(u.range, q); assert.ok(inside(u.range, inT), `${q}: ${new Date(inT)} should be inside`); assert.ok(!inside(u.range, outT), `${q}: ${new Date(outT)} should be outside`);
    assert.deepEqual(u.terms, ["dog"], q); assert.ok(u.label.startsWith(name), `${q}: label ${u.label}`);
  }
  assert.equal(understandQuery("dog sourdough", NOW).range, null);   // no date phrase: All time
  assert.equal(searchHonest({ nodes: [], query: "dog", now: NOW }).range, null);
});

test("number words one to twelve work for 'N days/weeks/months ago'", () => {
  const words = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
  words.forEach((w, i) => {
    const n = i + 1;
    for (const unit of ["days", "weeks", "months"]) {
      const u = understandQuery(`dog ${w} ${unit} ago`, NOW), digits = understandQuery(`dog ${n} ${unit} ago`, NOW);
      assert.ok(u.range, `${w} ${unit}`); assert.deepEqual(u.range, digits.range, `${w} equals ${n} for ${unit}`);
      assert.deepEqual(u.terms, ["dog"]);
    }
  });
  const m = understandQuery("two months ago", NOW);
  assert.ok(inside(m.range, D(2026, 9, 15)));
});

test("this week / this month / this year are exact calendar ranges from the injected date", () => {
  const wk = parseDate("x this week", NOW).range, mo = parseDate("x this month", NOW).range, yr = parseDate("x this year", NOW).range;
  assert.equal(wk.start, D(2026, 11, 14, 0)); assert.equal(new Date(wk.end).getDate(), 20);
  assert.equal(mo.start, D(2026, 11, 1, 0)); assert.equal(new Date(mo.end).getDate(), 31);
  assert.equal(yr.start, D(2026, 0, 1, 0)); assert.equal(new Date(yr.end).getMonth(), 11);
  // another reference date gives another range (the clock is injectable)
  assert.equal(parseDate("x this month", new Date(2026, 1, 10)).range.start, D(2026, 1, 1, 0));
  assert.equal(new Date(parseDate("x this month", new Date(2026, 1, 10)).range.end).getDate(), 28);
});

// ---------------- the screenshot bugs
const base = () => [
  page("li", "linkedin.example", "/about", "About LinkedIn", "About LinkedIn: a professional network. Learn about this company.", D(2026, 11, 3)),
  page("walk", "music.example", "/walk", "i walk this earth with you", "A song about this and that.", D(2026, 11, 8)),
  page("claude", "claude.example", "/projects", "Projects - Claude", "Claude is an AI built for problem solvers.", D(2026, 11, 9)),
  page("gh", "github.example", "/repos", "Your Repositories", "GitHub is where people build software.", D(2026, 11, 10)),
  page("agent", "agentic.example", "/guide", "Agentic coding patterns", "How agents plan and call tools.", D(2026, 10, 25)),
  page("web", "webdev.example", "/css", "CSS grid layout guide", "Responsive web development with grid.", D(2026, 10, 12)),
  page("yt", "youtube.example", "/watch", "Lo-fi beats to relax to", "Music for studying.", D(2026, 11, 11)),
];
const Qdog = "i searched about a dog this month";

test("'i searched about a dog this month' on a fixture WITHOUT a dog page: no strong match, never 'About LinkedIn' or the song", () => {
  const r = searchHonest({ nodes: base(), query: Qdog, now: NOW });
  assert.equal(r.status, "none");
  assert.deepEqual(r.results, []);
  assert.ok(!r.results.some((x) => x.node.id === "li" || x.node.id === "walk"));
  assert.deepEqual(r.words, ["dog"]);
  assert.equal(r.offer.allTime, true);            // "Search all time" is offered because a date range was applied
  assert.equal(r.anyStrong, false);
  // even over all time there is nothing for "dog"
  const all = searchHonest({ nodes: base(), query: Qdog, now: NOW, rangeOff: true });
  assert.equal(all.results.length, 0); assert.equal(all.range, null); assert.equal(all.dateRemoved, true);
});

test("same query WITH a dog page this month: that page is top-1 and strong; November pages are not shown", () => {
  const nodes = [...base(), page("dog", "youtube.example", "/dog", "Golden retriever puppy training", "Dog training tips for a new puppy.", D(2026, 11, 10))];
  const r = searchHonest({ nodes, query: Qdog, now: NOW });
  assert.equal(r.status, "ok"); assert.equal(r.results[0].node.id, "dog"); assert.equal(r.results[0].strength, "Strong");
  assert.equal(r.results.length, 1);
  assert.ok(r.results.every((x) => x.node.time >= D(2026, 11, 1, 0)), "nothing from November");
  assert.equal(r.offer.allTime, false);           // there is a strong match: no need to offer a wider search
});

test("the dog page last month: not shown under 'this month', shown after 'Search all time'", () => {
  const nodes = [...base(), page("dog", "youtube.example", "/dog", "Golden retriever puppy training", "Dog training tips for a new puppy.", D(2026, 10, 20))];
  const narrow = searchHonest({ nodes, query: Qdog, now: NOW });
  assert.equal(narrow.results.length, 0); assert.equal(narrow.offer.allTime, true); assert.match(narrow.label, /^this month/);
  const wide = searchHonest({ nodes, query: Qdog, now: NOW, rangeOff: true });
  assert.equal(wide.results[0].node.id, "dog"); assert.equal(wide.results[0].strength, "Strong");
});

test("a page with only the words about/this never matches (in any field), alone or with a real term", () => {
  const nodes = [page("only", "about.example", "/this", "About this", "this about about this", D(2026, 11, 2)), ...base()];
  for (const q of ["about this", "what about this", "i looked at this", "about this thing"]) {
    const r = searchHonest({ nodes, query: q, now: NOW, rangeOff: true });
    assert.ok(!r.results.some((x) => x.node.id === "only" || x.node.id === "li"), q);
  }
  const r = searchHonest({ nodes, query: "about this dog", now: NOW });
  assert.equal(r.results.length, 0);
  // filler words are never highlighted
  assert.deepEqual(highlightSegments("About this dog", understandQuery("about this dog", NOW).terms).filter((s) => s.hit).map((s) => s.text), ["dog"]);
});

test("honest labels: Strong needs every content term; weak partial matches are dropped; relevance is a word, never a percent", () => {
  const nodes = [
    page("both", "a.example", "/", "Sourdough starter guide", "feed it daily", D(2026, 11, 2)),
    page("one-title", "b.example", "/", "Starter kit for hikers", "gear", D(2026, 11, 3)),
    page("one-snip", "c.example", "/", "Unrelated page", "a note about a starter", D(2026, 11, 4)),
  ];
  const r = searchHonest({ nodes, query: "sourdough starter", now: NOW });
  assert.equal(r.results[0].node.id, "both"); assert.equal(r.results[0].strength, "Strong");
  assert.ok(r.results.some((x) => x.node.id === "one-title" && x.strength === "Possible"));   // half the terms, in the title
  assert.ok(!r.results.some((x) => x.node.id === "one-snip"));                                   // half the terms, only in the text: too weak
  assert.equal(strengthText("Strong"), "Strong match"); assert.equal(strengthText("Possible"), "Possible match");
  assert.ok(!/%/.test(strengthText("Strong") + strengthText("Possible")));
  assert.equal(classify({ tier: "semantic", semantic: 0.5 }, 1), null); assert.equal(classify({ tier: "semantic", semantic: 0.6 }, 1), "Possible"); assert.equal(classify({ tier: "semantic", semantic: 0.8 }, 1), "Strong");
  assert.equal(classify(null, 1), null);
});

test("Context is a boost only: it never hides pages from other domains; it can be cleared and the search widened", () => {
  const nodes = base();
  const ctx = { on: true, ids: new Set(["yt", "walk"]) };            // a research thread about youtube / music
  const on = searchHonest({ nodes, query: "agentic coding", now: NOW, context: ctx });
  const off = searchHonest({ nodes, query: "agentic coding", now: NOW, context: null });
  assert.equal(on.results[0].node.id, "agent"); assert.deepEqual(on.results.map((x) => x.node.id), off.results.map((x) => x.node.id));
  assert.equal(on.contextOn, true); assert.equal(off.contextOn, false);
  // nothing strong with Context ON: "Search all domains" is offered; without Context (and Source = All) it is not
  const none = searchHonest({ nodes, query: "dog", now: NOW, context: ctx });
  assert.equal(none.offer.allDomains, true);
  assert.equal(searchHonest({ nodes, query: "dog", now: NOW, context: null }).offer.allDomains, false);
  assert.equal(searchHonest({ nodes, query: "dog", now: NOW, context: null, sourceNarrowed: true }).offer.allDomains, true); // Source narrowed it
  // "×" on the chip: the same query without context
  const cleared = searchHonest({ nodes, query: "agentic coding", now: NOW, context: { on: false, ids: new Set() } });
  assert.equal(cleared.contextOn, false);
});

test("UI wiring: the context chip clears and widens, Context is OFF for the next search, header shows its state, no silent narrowing", () => {
  const js = src("dashboard-search.js"), dash = src("dashboard.js");
  assert.match(js, /state\.textContent = ctxInfo \? "Context: ON" : "Context: OFF"/);                 // visible in the results header
  assert.match(js, /`context: \$\{ctxInfo\.domains\.join\(", "\)\} (✕|\\u2715)`[\s\S]{0,80}opts\.noContext = true/); // one click clears it
  assert.match(js, /Search all domains/); assert.match(js, /Search all time/);
  assert.match(js, /if \(ctxOn && api\.clearContext\) api\.clearContext\(\)/);                          // the next search starts OFF
  assert.match(js, /if \(q !== opts\.text\) opts = \{ rangeOff: false, noContext: false, text: q \}/);   // a new query starts clean
  assert.match(js, /No good match for/); assert.match(js, /Add a topic to search for/);
  assert.match(dash, /clearContext: \(\) => setContext\(null\)/); assert.match(dash, /widen: \(\) =>/);
  assert.ok(!/scoreLabel|relevance \(relative\)/.test(js), "no percentage anywhere in the results");
  assert.match(js, /embed\(QUERY_PREFIX \+ redactText\(U\.contentText\)/);                              // only content words, masked, go to the embedding provider
});

// ---------------- the Prompt 6 golden fixture, re-run through the honest search
test("golden fixture through searchHonest: the top-1 and top-3 rates do not drop", () => {
  let top1 = 0, top3 = 0;
  for (const [q, want] of Q) {
    const r = searchHonest({ nodes: G, query: q, now: NOW, limit: 3, rangeOff: true });
    const ids = r.results.map((x) => x.node.id);
    if (ids[0] === want) top1++;
    if (ids.includes(want)) top3++; else console.log(`# golden miss: "${q}" -> ${ids.join(",")}`);
  }
  console.log(`# golden fixture via searchHonest: top-1 ${top1}/${Q.length}, top-3 ${top3}/${Q.length} (was 19/19 and 19/19 before this change)`);
  assert.equal(top3, Q.length); assert.equal(top1, Q.length);
});
