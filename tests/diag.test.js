import test from "node:test";
import assert from "node:assert/strict";
import { redact, makeEvent, pushEvent, formatDiagnostics, MAX_EVENTS } from "../lib/diag.js";

test("redact removes URLs, keys and long tokens", () => {
  const r = redact("fetch failed for https://example.com/a?b=1 with Bearer abc.def-123 and sk-live_ABCDEFGH12345 and " + "x".repeat(40));
  assert.ok(!/example\.com|abc\.def|ABCDEFGH|xxxxxxxx/.test(r), r);
  assert.match(r, /\[url\]/);
});
test("events are short and the list keeps only the last 50", () => {
  assert.ok(makeEvent("e", "y".repeat(500).replace(/y{32,}/g, "a b ")).msg.length <= 160);
  let list = [];
  for (let i = 0; i < 80; i++) list = pushEvent(list, makeEvent("t", "event " + i, i));
  assert.equal(list.length, MAX_EVENTS);
  assert.equal(list[0].msg, "event 30");
  assert.equal(list.at(-1).msg, "event 79");
});
test("diagnostics text has no URLs and handles an empty log", () => {
  const txt = formatDiagnostics([makeEvent("capture", "failed on https://secret.example/x", 0)], { version: "0.1.0", nodes: 3, now: 0 });
  assert.ok(!txt.includes("secret.example"));
  assert.match(txt, /pages: 3/);
  assert.match(formatDiagnostics([], {}), /\(no events\)/);
});
