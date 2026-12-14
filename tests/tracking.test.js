import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  MODES, DEFAULT_MODE, normalizeMode, effectiveMode, captureDecision, needsIndex, startSession, stopSession, activeOf, settingsOnStart, settingsOnStop,
  filterBySession, sessionRows, shouldNudge, NUDGE_MIN_PAGES, NUDGE_WINDOW_MS, endOfToday, suggestedName, storageBreakdown, LIGHT_NOTE, cleanName,
} from "../lib/tracking.js";
import { buildBackup, parseBackup, cleanSessions, mergeSessions, cleanNode } from "../lib/backup.js";
import { pageDoc, PAGE_FIELDS, isSyncable } from "../lib/cloud.js";
import { groupSessions } from "../lib/treesessions.js";
import { upgradeDb } from "../lib/db.js";

const src = (f) => readFileSync(new URL("../" + f, import.meta.url), "utf8");
const MIN = 60000;
const NOW = 1.8e12;
const pg = (id, title, host, ago, extra = {}) => ({ id, url: `https://${host}/p/${id}`, title, time: NOW - ago * MIN, snippet: "", ...extra });

// ---------------- modes
test("tracking modes: light is the default; Pause maps to off; an active session means research", () => {
  assert.deepEqual(MODES, ["light", "research", "off"]); assert.equal(DEFAULT_MODE, "light");
  assert.equal(normalizeMode(undefined), "light"); assert.equal(normalizeMode("pink"), "light"); assert.equal(normalizeMode("research"), "research");
  assert.equal(effectiveMode({}), "light");
  assert.equal(effectiveMode({ paused: true, trackingMode: "research" }), "off");
  assert.equal(effectiveMode({ trackingMode: "off" }), "off");
  assert.equal(effectiveMode({ trackingMode: "light", activeSession: { id: "s1" } }), "research");
  assert.equal(effectiveMode({ paused: true, trackingMode: "light", activeSession: { id: "s1" } }), "off"); // Pause wins over a session
});

test("light capture stores no snippet, screenshot or embedding; research capture stores all three", () => {
  const page = { url: "https://a.example/x", title: "T", snippet: "text", hasPassword: false };
  const light = captureDecision({ mode: "light", page });
  assert.deepEqual([light.capture, light.keepSnippet, light.takeShot, light.embed, light.trackMode, light.sessionId], [true, false, false, false, "light", null]);
  const research = captureDecision({ mode: "research", page });
  assert.deepEqual([research.capture, research.keepSnippet, research.takeShot, research.embed, research.trackMode], [true, true, true, true, "research"]);
  assert.equal(captureDecision({ mode: "research", page, activeSession: { id: "s1" } }).sessionId, "s1");
  assert.equal(captureDecision({ mode: "light", page, activeSession: { id: "s1" } }).sessionId, null); // only research pages carry a session
  // how the background uses it: the node gets the snippet / screenshot only when the decision allows it, and light pages are never indexed
  const bg = src("background.js");
  assert.match(bg, /snippet: decision\.keepSnippet \? redactText\(page\.snippet \|\| ""\) : ""/);
  assert.match(bg, /decision\.takeShot \? await captureShot\(tabId, page\.url\) : \{ blob: null, status: "light mode \(no screenshot\)" \}/);
  assert.match(bg, /if \(decision\.embed\) kickIndexer\(\)/);
  assert.match(bg, /trackMode: decision\.trackMode/); assert.match(bg, /sessionId: decision\.sessionId/);
  assert.match(src("lib/indexer.js"), /!needsIndex\(n\)/);
  assert.equal(needsIndex({ trackMode: "light" }), false); assert.equal(needsIndex({ trackMode: "research" }), true);
  assert.equal(needsIndex({ id: "old" }), true, "pages stored before this change are untouched and still indexed");
});

test("a page with a password field is never captured, in any mode; off captures nothing", () => {
  const pw = { url: "https://a.example/login", title: "x", snippet: "", hasPassword: true };
  for (const mode of ["light", "research", "off"]) { const d = captureDecision({ mode, page: pw }); assert.equal(d.capture, false, mode); }
  assert.equal(captureDecision({ mode: "off", page: { url: "https://a.example/", hasPassword: false } }).capture, false);
  assert.equal(captureDecision({ mode: "light", page: null }).capture, false);
  assert.match(src("background.js"), /if \(!decision\.capture\) return; \/\/ a page with a password field is never captured, in any mode/);
});

// ---------------- sessions
test("sessions: start and stop switch the mode (research while active, light after Stop); only one active; a name is required", () => {
  let sessions = [];
  assert.match(startSession(sessions, { name: "   ", now: 1 }).error, /name/);
  const a = startSession(sessions, { name: "  Dog   training ", type: "study", now: 1000 });
  assert.equal(a.session.name, "Dog training"); assert.deepEqual([a.session.type, a.session.active, a.session.endedAt, a.session.startedAt], ["study", true, null, 1000]);
  sessions = a.sessions;
  assert.match(startSession(sessions, { name: "Second", now: 2000 }).error, /already active/);          // only one active session
  const s1 = settingsOnStart(a.session);
  assert.equal(s1.trackingMode, "research"); assert.deepEqual(s1.activeSession, { id: a.session.id, name: "Dog training", type: "study" });
  assert.equal(effectiveMode({ trackingMode: s1.trackingMode, activeSession: s1.activeSession }), "research");
  const b = stopSession(sessions, 5000);
  assert.deepEqual([b.session.active, b.session.endedAt], [false, 5000]); assert.equal(activeOf(b.sessions), null);
  const s2 = settingsOnStop(); assert.deepEqual(s2, { trackingMode: "light", activeSession: null });
  assert.equal(effectiveMode(s2), "light");
  assert.match(stopSession(b.sessions).error, /No active session/);
  assert.equal(startSession(b.sessions, { name: "Again", now: 6000 }).session.active, true);           // a new one can start after Stop
  assert.equal(startSession([], { name: "x", type: "weird", now: 1 }).session.type, "research");
  assert.equal(cleanName("x".repeat(200)).length, 60);
});

test("session filter and list rows: All / No session (including every older page) / one session; name, type, date range, page count", () => {
  const nodes = [{ id: "a", sessionId: "s1" }, { id: "b", sessionId: "s1" }, { id: "c", sessionId: "s2" }, { id: "old" }, { id: "old2", sessionId: null }];
  assert.equal(filterBySession(nodes, "all").length, 5);
  assert.deepEqual(filterBySession(nodes, "none").map((n) => n.id), ["old", "old2"]);
  assert.deepEqual(filterBySession(nodes, "s1").map((n) => n.id), ["a", "b"]);
  assert.equal(filterBySession(nodes, "missing").length, 0);
  const rows = sessionRows([{ id: "s1", name: "A", type: "research", startedAt: 100, endedAt: 200, active: false }, { id: "s2", name: "B", type: "study", startedAt: 300, endedAt: null, active: true }], nodes);
  assert.deepEqual(rows.map((r) => [r.name, r.type, r.count, r.active]), [["B", "study", 1, true], ["A", "research", 2, false]]);
  assert.deepEqual([rows[1].startedAt, rows[1].endedAt], [100, 200]);
});

test("DB migration v3 -> v4 adds only the sessions store; older pages simply have no sessionId", () => {
  const mk = (existing = []) => { const made = []; return { made, objectStoreNames: { contains: (n) => existing.includes(n) }, createObjectStore(n, o) { made.push([n, o.keyPath]); return { createIndex() {} }; } }; };
  const v3 = mk(["nodes", "shots", "embeddings", "chats", "summaries"]); upgradeDb(v3, 3);
  assert.deepEqual(v3.made, [["sessions", "id"]]);
  assert.match(src("lib/db.js"), /DB_VERSION = 4/);
  assert.match(src("lib/db.js"), /for \(const s of \["nodes", "shots", "embeddings", "sessions"\]\) tx\.objectStore\(s\)\.clear\(\)/); // Clear ALL also clears sessions
  assert.equal(filterBySession([{ id: "old-page" }], "none").length, 1);
});

// ---------------- the nudge
const sim = (n, ago0 = 1, term = "sourdough") => Array.from({ length: n }, (_, i) => pg("p" + i, `${term} starter tips ${i}`, `site${i}.example`, ago0 + i));
test("nudge: fires at 3 similar pages in 10 minutes, and not otherwise", () => {
  assert.equal(NUDGE_MIN_PAGES, 3); assert.equal(NUDGE_WINDOW_MS, 10 * MIN);
  const r = shouldNudge({ pages: sim(3), now: NOW });
  assert.equal(r.fire, true); assert.equal(r.term, "sourdough"); assert.ok(r.count >= 3);
  assert.equal(shouldNudge({ pages: sim(2), now: NOW }).fire, false);                                    // too few
  assert.equal(shouldNudge({ pages: sim(3, 11), now: NOW }).fire, false);                               // all older than 10 minutes
  assert.equal(shouldNudge({ pages: [...sim(2), pg("x", "Weather tomorrow", "news.example", 2)], now: NOW }).fire, false); // only two share a term
  assert.equal(shouldNudge({ pages: [pg("a", "Cats", "a.example", 1), pg("b", "Boats", "b.example", 2), pg("c", "Taxes", "c.example", 3)], now: NOW }).fire, false); // three pages, nothing in common
  assert.equal(shouldNudge({ pages: sim(3), now: NOW, activeSession: { id: "s1" } }).fire, false);       // a session is already running
  assert.equal(shouldNudge({ pages: sim(3), now: NOW, dismissedUntil: NOW + 1 }).fire, false);           // "No" / "Not today"
  assert.equal(shouldNudge({ pages: sim(3), now: NOW, dismissedUntil: NOW - 1 }).fire, true);
  assert.equal(shouldNudge({ pages: sim(3).map((p) => ({ ...p, sample: true })), now: NOW }).fire, false); // sample pages never count
  assert.equal(shouldNudge({ pages: [], now: NOW }).fire, false);
  // the same site alone counts as shared terms too
  assert.equal(shouldNudge({ pages: [pg("a", "One", "github.com", 1), pg("b", "Two", "github.com", 2), pg("c", "Three", "github.com", 3)], now: NOW }).term, "github");
  assert.equal(suggestedName("sourdough"), "Sourdough research"); assert.equal(suggestedName(null), "Research");
  assert.ok(endOfToday(NOW) > NOW && endOfToday(NOW) - NOW <= 86400000);
});

test("the nudge never starts a session or changes the mode: Yes only opens the prefilled form, No / Not today only dismiss", () => {
  const s = src("dashboard-sessions.js");
  const yes = s.match(/nudgeYes"\)\.addEventListener\("click", \(\) => \{([^}]*)\}\);/)[1];
  assert.ok(!/startSession|putSession|setSettings|start\(/.test(yes), "Yes must not start anything: " + yes);
  assert.match(yes, /sessName"\)\.value = suggestedName/);
  const checker = s.slice(s.indexOf("async function checkNudge()"), s.indexOf("const dismiss"));
  assert.ok(!/startSession|putSession|setSettings/.test(checker), "checking for research changes nothing");
  assert.match(s, /dismiss\(Date\.now\(\) \+ 30 \* 60 \* 1000\)/); assert.match(s, /dismiss\(endOfToday\(\)\)/);
  // the only places a session is started: the Start button / Enter in the form
  assert.equal((s.match(/startSession\(/g) || []).length, 1);
});

// ---------------- backup and sync
test("backup round trip with sessions and per-page session ids; older backups still import; imported sessions are never active", () => {
  const nodes = [{ id: "a", url: "https://a.example/1", title: "A", time: 1000, snippet: "text", trackMode: "research", sessionId: "s1" }, { id: "b", url: "https://b.example/", title: "B", time: 2000, snippet: "", trackMode: "light" }];
  const sessions = [{ id: "s1", name: "Dog research", type: "research", startedAt: 900, endedAt: 3000, active: false }, { id: "s2", name: "Exam", type: "study", startedAt: 3500, endedAt: null, active: true }];
  const file = JSON.stringify(buildBackup({ nodes, settings: {}, sessions, now: 5000 }));
  const p = parseBackup(file);
  assert.equal(p.ok, true);
  assert.deepEqual(p.nodes.map((n) => [n.id, n.sessionId, n.trackMode]), [["a", "s1", "research"], ["b", null, "light"]]);
  assert.deepEqual(p.sessions.map((s) => [s.id, s.name, s.type, s.active]), [["s1", "Dog research", "research", false], ["s2", "Exam", "study", false]]);
  assert.deepEqual(mergeSessions([{ id: "s1" }], p.sessions).map((s) => s.id), ["s2"]);   // existing local sessions win
  // an older backup (no sessions, no session ids) imports as before
  const old = JSON.stringify({ format: "ttw-backup", version: 1, exportedAt: 1, settings: {}, nodes: [{ id: "o", url: "https://o.example/", title: "Old", time: 500, snippet: "s", parentId: null }] });
  const po = parseBackup(old);
  assert.equal(po.ok, true); assert.deepEqual(po.sessions, []); assert.equal(po.nodes[0].sessionId, null); assert.equal(po.nodes[0].snippet, "s");
  // a backup from this build is still readable by the old reader's rules: same format marker and version
  assert.equal(JSON.parse(file).format, "ttw-backup"); assert.equal(JSON.parse(file).version, 1);
  assert.deepEqual(cleanSessions("junk"), []); assert.deepEqual(cleanSessions([{ id: "x" }, null, { id: "y", startedAt: -1 }]), []);
  assert.equal(cleanNode({ id: "n", url: "https://a.example/", time: 5, sessionId: 42 }).sessionId, null);
});

test("cloud sync stays exactly the nine metadata fields: no session names, types or ids, no mode", () => {
  const d = pageDoc({ id: "a", url: "https://a.example/", title: "T", time: 5, sessionId: "s1", trackMode: "research", snippet: "S", sessionName: "Dog research", sessionType: "study" });
  assert.deepEqual(Object.keys(d).sort(), [...PAGE_FIELDS].sort());
  assert.equal(PAGE_FIELDS.length, 9);
  assert.ok(!/s1|research|Dog|study|trackMode|sessionId/.test(JSON.stringify(d.title === "T" ? { ...d, title: "T" } : d).replace(/"url":"[^"]*"/, "")));
  assert.ok(!/sessions/.test(src("lib/cloud.js") + src("lib/cloudsync.js")), "the sync code never touches sessions");
  assert.equal(isSyncable({ id: "a", url: "https://a.example/", sample: false, trackMode: "light" }, []), true);       // Light pages follow the existing rules
  assert.equal(isSyncable({ id: "a", url: "https://a.example/", sample: false, sessionId: "s1" }, []), true);          // so do research-session pages
  assert.equal(isSyncable({ id: "a", url: "https://a.example/", sample: true }, []), false);
});

// ---------------- tree, storage panel, UI
test("the Tree groups a named session's pages by sessionId, not by the time gap; other pages keep the gap grouping", () => {
  const H = 3600000;
  const nodes = [
    { id: "a", time: 1e12, url: "https://a.example/", title: "a", sessionId: "s1" }, { id: "b", time: 1e12 + 5 * H, url: "https://a.example/b", title: "b", sessionId: "s1" },
    { id: "c", time: 1e12 + 9 * H, url: "https://c.example/", title: "c", sessionId: null }, { id: "d", time: 1e12 + 9 * H + 60000, url: "https://c.example/d", title: "d" },
  ];
  const g = groupSessions(nodes);
  const s1 = g.find((x) => x.id === "ses-s1");
  assert.deepEqual(s1.nodes.map((n) => n.id), ["a", "b"]);                       // five hours apart, same session
  assert.equal(g.find((x) => x.nodes.some((n) => n.id === "c")).count, 2);        // the rest: by the time gap as before
  assert.equal(g.length, 2);
});

test("storage breakdown: light pages, session pages, screenshots and the search index with approximate sizes", () => {
  const nodes = [{ id: "a", trackMode: "light", url: "https://a.example/", title: "A" }, { id: "b", trackMode: "research", sessionId: "s1", url: "https://b.example/", title: "B", snippet: "x".repeat(500) }, { id: "c", url: "https://c.example/", title: "old" }];
  const b = storageBreakdown({ nodes, shots: [{ size: 30000 }, { size: 20000 }], embeddingCount: 2 });
  assert.deepEqual([b.light.pages, b.session.pages, b.research.pages], [1, 1, 1]);
  assert.equal(b.screenshots.count, 2); assert.equal(b.screenshots.bytes, 50000); assert.equal(b.index.vectors, 2); assert.equal(b.index.bytes, 2 * 768 * 4);
  assert.ok(b.session.bytes > b.light.bytes, "a page with a snippet is bigger than a light page");
  assert.equal(LIGHT_NOTE, "Light mode stores no snippets, screenshots or search index.");
  assert.ok(src("dashboard.html").includes(LIGHT_NOTE));
  assert.match(src("dashboard.html"), /480 px wide JPEGs \(quality 0\.6/);
  assert.match(src("background.js"), /const SHOT_WIDTH = 480;/); assert.match(src("background.js"), /const SHOT_QUALITY = 0\.6;/);
});

test("UI wiring: Start research with a name and Research/Study choice, a pill with Stop, the Session filter, the sessions in the List view", () => {
  const html = src("dashboard.html"), js = src("dashboard.js"), mod = src("dashboard-sessions.js");
  for (const id of ["sessStart", "sessName", "sessType", "sessGo", "sessStop", "sessPill", "sessionSel", "sessionList", "nudge", "nudgeYes", "nudgeNo", "nudgeToday", "trackMode", "storageText"]) assert.match(html, new RegExp(`id="${id}"`), id);
  assert.match(html, /<option value="research">Research<\/option><option value="study">Study<\/option>/);
  assert.match(html, /Looks like research\. Start a session\?/);
  assert.match(js, /filterBySession\(sourceFilter\(raw, state\.source\), state\.sessionFilter\)/);
  assert.match(js, /sessionsApi\.renderList\(\$\("sessionList"\)\)/); assert.match(js, /import\("\.\/dashboard-sessions\.js"\)/);
  assert.match(mod, /await setSettings\(settingsOnStart\(r\.session\)\)/); assert.match(mod, /await setSettings\(settingsOnStop\(\)\)/);
  assert.ok(!/innerHTML/.test(mod));
  const css = src("dashboard.css"); assert.match(css, /\.nudge \{ position: fixed/);
});
