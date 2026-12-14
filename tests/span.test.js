import test from "node:test";
import assert from "node:assert/strict";
import { spanOf, yearMonthOverview, jumpTimeForYear, jumpTimeForMonth, windowAround, applyDateFilter, ALL_TIME, isAllTime, tickHeight, spanText } from "../lib/span.js";
import { generateYearSamples, generateSamples } from "../lib/sample.js";
import { planSamples } from "../lib/demo.js";
import { layoutTree } from "../lib/tree.js";
import { buildFlow } from "../lib/flow.js";
import { rankHybrid } from "../lib/search.js";

const T = (y, m, d = 10, h = 12) => new Date(y, m, d, h).getTime();
const N = (id, time, extra = {}) => ({ id, time, url: "https://a.example/" + id, title: id, snippet: "", ...extra });

test("spanOf and the default 'All time' filter", () => {
  assert.equal(spanOf([]), null);
  const s = spanOf([N("a", T(2023, 0)), N("b", T(2026, 5)), N("c", T(2024, 3))]);
  assert.deepEqual([s.first, s.last, s.count, s.years], [T(2023, 0), T(2026, 5), 3, 4]);
  assert.equal(isAllTime(ALL_TIME), true); assert.equal(isAllTime(undefined), true);
  const nodes = [N("a", T(2023, 0)), N("b", T(2026, 5))];
  assert.equal(applyDateFilter(nodes, ALL_TIME), nodes); // starts as All time: nothing removed
  assert.deepEqual(applyDateFilter(nodes, { kind: "range", start: T(2025, 0), end: T(2027, 0) }).map((n) => n.id), ["b"]);
  assert.match(spanText(nodes), /^All time: 2 pages, 4 years/);
  assert.match(spanText([]), /no pages yet/);
});

test("year/month grouping: newest year first, months placed correctly, counts add up", () => {
  const nodes = [N("a", T(2023, 11, 31, 23)), N("b", T(2024, 0, 1, 0)), N("c", T(2024, 0, 20)), N("d", T(2026, 5)), N("e", T(2024, 6))];
  const ov = yearMonthOverview(nodes);
  assert.deepEqual(ov.map((y) => y.year), [2026, 2024, 2023]);
  assert.deepEqual(ov.map((y) => y.count), [1, 3, 1]);
  const y24 = ov[1];
  assert.equal(y24.months.length, 12);
  assert.deepEqual([y24.months[0].count, y24.months[6].count, y24.months[1].count], [2, 1, 0]);
  assert.equal(y24.months[0].first, T(2024, 0, 1, 0)); assert.equal(y24.months[0].last, T(2024, 0, 20));
  assert.equal(ov.reduce((a, y) => a + y.months.reduce((b, m) => b + m.count, 0), 0), nodes.length);
  assert.deepEqual(yearMonthOverview([]), []);
});

test("jump targets: a year goes to its newest page, a month to that month's newest, empty months to null", () => {
  const ov = yearMonthOverview([N("a", T(2024, 0, 2)), N("b", T(2024, 5, 9)), N("c", T(2025, 2, 3))]);
  assert.equal(jumpTimeForYear(ov, 2024), T(2024, 5, 9));
  assert.equal(jumpTimeForMonth(ov, 2024, 0), T(2024, 0, 2));
  assert.equal(jumpTimeForMonth(ov, 2024, 3), null);
  assert.equal(jumpTimeForYear(ov, 1999), null);
});

test("windowAround: newest by default, centred on a time, never more than max, nothing invented", () => {
  const nodes = Array.from({ length: 500 }, (_, i) => N("n" + String(i).padStart(3, "0"), 1e12 + i * 1000));
  const newest = windowAround(nodes, null, 60);
  assert.equal(newest.length, 60); assert.equal(newest[59].id, "n499");
  const mid = windowAround(nodes, 1e12 + 250 * 1000, 60);
  assert.equal(mid.length, 60); assert.ok(mid.some((n) => n.id === "n250"));
  assert.ok(mid[0].time < mid[59].time);
  assert.equal(windowAround(nodes, 0, 60)[0].id, "n000");           // before the first page: the oldest window
  assert.equal(windowAround(nodes, 9e15, 60)[59].id, "n499");       // after the last page: the newest window
  assert.equal(windowAround(nodes.slice(0, 10), 5, 60).length, 10); // fewer than max: everything
  assert.equal(windowAround([], 5, 60).length, 0);
  assert.equal(windowAround(nodes, NaN, 60)[59].id, "n499");
});

test("tick heights are bounded and monotonic", () => {
  assert.equal(tickHeight(0, 10), 2);
  assert.ok(tickHeight(1, 100) >= 3 && tickHeight(100, 100) <= 18);
  assert.ok(tickHeight(50, 100) > tickHeight(5, 100));
  assert.ok(Number.isFinite(tickHeight(5, 0)));
});

test("the 3-year sample: about three years, all SAMPLE, fake hosts, valid branches, deterministic", () => {
  const now = Date.UTC(2026, 5, 15);
  const s = generateYearSamples(now);
  const ov = yearMonthOverview(s);
  const span = spanOf(s);
  assert.ok((span.last - span.first) / 86400000 > 1000, "spans about three years (more than 1000 days)");
  assert.ok(ov.length >= 3);
  assert.ok(s.length > generateSamples(now).length);
  assert.ok(s.every((n) => n.sample === true && /^https:\/\/[a-z0-9.-]+\.example\//.test(n.url) && n.imported === false));
  const ids = new Set(s.map((n) => n.id));
  assert.equal(ids.size, s.length);
  for (const n of s) if (n.parentId) { assert.ok(ids.has(n.parentId), n.id); assert.ok(s.find((p) => p.id === n.parentId).time <= n.time, "parent is not later than child: " + n.id); }
  assert.ok(s.filter((n) => n.parentId === null).length >= 6, "several topics");
  assert.deepEqual(generateYearSamples(now), s);
  // base samples are unchanged and still included
  const base = generateSamples(now);
  assert.ok(base.every((b) => s.some((n) => n.id === b.id && n.time === b.time)));
  // the flow builder accepts it
  assert.ok(buildFlow(s).branches.length > 0);
});

test("Prepare demo only replaces sample pages; the 3-year plan never touches real or imported history", () => {
  const real = N("real-1", T(2022, 3), { sample: false }), imp = N("imp-1", T(2021, 3), { imported: true, sample: false });
  const plan = planSamples([real, imp, N("sample-0-0", T(2025, 1), { sample: true })], Date.UTC(2026, 5, 15), { years: true });
  assert.deepEqual(plan.removeIds, ["sample-0-0"]);
  assert.ok(plan.add.length > 42 && plan.add.every((n) => n.sample === true));
  assert.ok(!plan.add.some((n) => n.id === "real-1" || n.id === "imp-1"));
  assert.equal(planSamples([], Date.UTC(2026, 5, 15)).add.length, generateSamples(Date.UTC(2026, 5, 15)).length); // default unchanged
});

// ---- 50,000-node performance guard (Node timings only: these do not measure drawing)
test("50,000 nodes: window, layout, overview and search finish quickly; no data is dropped", () => {
  const nodes = [];
  const words = ["alpha", "bravo", "charlie", "delta", "echo", "foxtrot", "golf", "hotel", "india", "juliet"];
  const start = Date.UTC(2018, 0, 1);
  for (let i = 0; i < 50000; i++) {
    const w = [words[i % 10], words[(i * 7) % 10], words[(i * 3) % 10]];
    nodes.push({ id: "n" + i, time: start + i * 3600 * 1000 * 2, url: `https://site${i % 200}.example/p/${i}`, title: `${w[0]} ${w[1]} notes ${i}`, snippet: `${w[2]} ${w[0]} text about ${w[1]} number ${i}`, parentId: i % 9 === 0 ? null : "n" + (i - 1) });
  }
  const timed = (label, fn) => { const t = performance.now(); const r = fn(); const ms = performance.now() - t; console.log(`# perf ${label}: ${ms.toFixed(1)} ms`); return { r, ms }; };
  const win = timed("windowAround 50k -> 300", () => windowAround(nodes, start + 25000 * 7200000, 300));
  const strip = timed("windowAround 50k -> 60", () => windowAround(nodes, null, 60));
  const lay = timed("layoutTree on the 300 shown", () => layoutTree(win.r));
  const ov = timed("yearMonthOverview 50k", () => yearMonthOverview(nodes));
  const kw = timed("keyword search 50k (rankHybrid, no vectors)", () => rankHybrid({ nodes, vectors: null, queryVec: null, query: "alpha bravo", limit: 5 }));
  assert.equal(win.r.length, 300); assert.equal(strip.r.length, 60); assert.ok(lay.r.items.length === 300);
  assert.equal(ov.r.reduce((a, y) => a + y.count, 0), 50000); // the overview sees every node
  assert.ok(ov.r.length >= 5);
  assert.equal(nodes.length, 50000);
  for (const x of [win, strip, lay, ov, kw]) assert.ok(x.ms < 3000, "under 3 s");
});
