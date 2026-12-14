import test from "node:test";
import assert from "node:assert/strict";
import { buildBackup, parseBackup, mergeNodes, mergeExclude, pickSettings } from "../lib/backup.js";
import { pickShotsToPrune, formatBytes, nodeWarning, NODE_WARN } from "../lib/storage.js";

const N = (id, extra = {}) => ({ id, url: `https://a.com/${id}`, title: id, time: 1000 + id.length, snippet: "s", parentId: null, hasShot: true, sample: false, ...extra });

test("backup never contains the API key; provider is reference only", () => {
  const b = buildBackup({ nodes: [N("a")], settings: { embedApiKey: "sk-secret", embedBaseUrl: "https://x/v1", embedProvider: "api", theme: "dark" } }); // a stale theme value is not exported
  const s = JSON.stringify(b);
  assert.ok(!s.includes("sk-secret") && !s.includes("embedApiKey") && !s.includes("apiKey"));
  assert.ok(!("theme" in b.settings) && !s.includes("theme"), "the dashboard is dark only: no theme in backups");
  assert.equal(b.nodes[0].hasShot, false); // restored only when a screenshot is really imported
});

test("round trip, then merge by id keeps local nodes and drops dangling parents", () => {
  const b = buildBackup({ nodes: [N("a"), N("bb", { parentId: "a" }), N("ccc", { parentId: "gone" })], settings: {}, shots: [{ nodeId: "a", dataUrl: "data:image/jpeg;base64,AAAA" }] });
  const p = parseBackup(JSON.stringify(b));
  assert.equal(p.ok, true);
  assert.equal(p.nodes.length, 3);
  assert.equal(p.shots.length, 1);
  const m = mergeNodes([N("a", { title: "LOCAL" })], p.nodes, new Set(p.shots.map((s) => s.nodeId)));
  assert.equal(m.present, 1);
  assert.deepEqual(m.add.map((n) => n.id), ["bb", "ccc"]);
  assert.equal(m.add.find((n) => n.id === "bb").parentId, "a");
  assert.equal(m.add.find((n) => n.id === "ccc").parentId, null);
});

test("bad files are rejected with a clear message", () => {
  const cases = [
    ["", /empty/i], ["not json", /valid JSON/i], ["[]", /not a Time-Travel/i],
    [JSON.stringify({ format: "other", nodes: [] }), /wrong format/i],
    [JSON.stringify({ format: "ttw-backup", version: 99, nodes: [] }), /Unsupported backup version 99/],
    [JSON.stringify({ format: "ttw-backup", version: 1 }), /no list of pages/],
    [JSON.stringify({ format: "ttw-backup", version: 1, nodes: [] }), /no pages/],
    [JSON.stringify({ format: "ttw-backup", version: 1, nodes: [{ id: 1 }, { id: "x", url: "javascript:alert(1)", time: 5 }] }), /None of the pages/],
  ];
  for (const [text, re] of cases) { const r = parseBackup(text); assert.equal(r.ok, false, text); assert.match(r.error, re); }
});

test("invalid nodes are skipped, duplicate ids and bad screenshots dropped, settings sanitised", () => {
  const file = { format: "ttw-backup", version: 1,
    nodes: [N("a"), N("a"), { id: "b", url: "ftp://x", time: 1 }, N("c", { title: 5 })],
    shots: [{ nodeId: "zzz", dataUrl: "data:image/jpeg;base64,AA" }, { nodeId: "a", dataUrl: "http://evil/x.jpg" }, { nodeId: "a", dataUrl: "data:image/jpeg;base64,AA" }],
    settings: { theme: "pink", embedBaseUrl: "https://evil.example", embedApiKey: "k", effects: false, excludeUser: ["x.com", 5, " "] } };
  const p = parseBackup(JSON.stringify(file));
  assert.equal(p.ok, true);
  assert.deepEqual(p.nodes.map((n) => n.id), ["a", "c"]);
  assert.equal(p.skipped, 2);
  assert.equal(p.shots.length, 1);
  assert.deepEqual(p.settings, { effects: false, excludeUser: ["x.com"] });
  assert.equal(p.nodes[1].title, p.nodes[1].url); // non-string title falls back to the URL
});

test("mergeExclude unions without duplicates; pickSettings defaults", () => {
  assert.deepEqual(mergeExclude(["a"], ["a", "b"]), ["a", "b"]);
  assert.equal(pickSettings({}).stripLayout, "flow");
});

test("screenshot cap prunes the oldest first, only as many as needed", () => {
  const shots = [{ nodeId: "new", time: 30, size: 100 }, { nodeId: "old", time: 10, size: 100 }, { nodeId: "mid", time: 20, size: 100 }];
  assert.deepEqual(pickShotsToPrune(shots, 300), []);
  assert.deepEqual(pickShotsToPrune(shots, 250), ["old"]);
  assert.deepEqual(pickShotsToPrune(shots, 150), ["old", "mid"]);
});

test("formatting and the 4000-node warning", () => {
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(1536), "1.5 KB");
  assert.equal(formatBytes(5 * 1048576), "5.0 MB");
  assert.equal(nodeWarning(NODE_WARN - 1), "");
  assert.match(nodeWarning(NODE_WARN), /4000 saved pages/);
});
