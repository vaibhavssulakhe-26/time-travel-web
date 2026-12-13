import test from "node:test";
import assert from "node:assert/strict";
import { backoffMs, nextState, planQueue, freshState, statusText, MAX_NODE_ATTEMPTS, BACKOFF_MAX_MS } from "../lib/indexq.js";
import { embed, testConnection, EmbedError, TIMEOUT_MS } from "../lib/embed.js";
import { cosine } from "../lib/search.js";

test("backoff grows exponentially and is capped; rate limits wait longer", () => {
  assert.equal(backoffMs(1, "offline"), 15000);
  assert.equal(backoffMs(2, "offline"), 30000);
  assert.equal(backoffMs(3, "offline"), 60000);
  assert.equal(backoffMs(30, "offline"), BACKOFF_MAX_MS);
  assert.ok(backoffMs(1, "ratelimit") > backoffMs(1, "offline"));
});

test("provider down pauses with backoff and one success resumes", () => {
  let s = freshState();
  s = nextState(s, { ok: false, kind: "offline", nodeId: "a" }, 1000);
  assert.equal(s.nextAt, 1000 + 15000);
  s = nextState(s, { ok: false, kind: "offline", nodeId: "a" }, 20000);
  assert.equal(s.nextAt, 20000 + 30000);
  assert.equal(s.attempts.a, undefined); // a provider outage is not the page's fault
  s = nextState(s, { ok: true, nodeId: "a" }, 60000);
  assert.deepEqual([s.failures, s.kind, s.nextAt], [0, null, 0]);
});

test("a page that keeps failing alone is skipped after 3 attempts", () => {
  let s = freshState();
  for (let i = 0; i < MAX_NODE_ATTEMPTS; i++) s = nextState(s, { ok: false, kind: "http", nodeId: "bad" }, i);
  const nodes = [{ id: "bad", time: 3, url: "https://a.com/1" }, { id: "good", time: 2, url: "https://a.com/2" }];
  const p = planQueue({ nodes, have: new Map(), key: "k", state: s });
  assert.deepEqual(p.todo.map((n) => n.id), ["good"]);
  assert.equal(p.gaveUp, 1);
});

test("plan: newest first, only missing or other-model vectors, excluded pages skipped", () => {
  const nodes = [{ id: "a", time: 1, url: "https://a.com" }, { id: "b", time: 2, url: "https://a.com" }, { id: "c", time: 3, url: "https://x.com" }, { id: "d", time: 4, url: "https://a.com" }];
  const have = new Map([["a", "m1"], ["b", "m2"], ["d", "m2"]]);
  const p = planQueue({ nodes, have, key: "m2", skip: (n) => n.url.includes("x.com") });
  assert.deepEqual(p.todo.map((n) => n.id), ["a"]); // a: other model; b,d done; c excluded
  assert.equal(p.total, 3);
  assert.equal(p.done, 2);
});

test("status text shows Indexing x/y and the retry wait", () => {
  assert.equal(statusText({ total: 10, done: 3 }), "Indexing 3/10");
  assert.match(statusText({ total: 10, done: 3, kind: "offline", waitMs: 30000 }), /Indexing 3\/10: provider unavailable, retrying in 30 s/);
  assert.match(statusText({ total: 10, done: 10, ready: true }), /ready/);
  assert.match(statusText({ paused: true }), /paused/);
});

test("vectors of different sizes are never compared", () => {
  assert.equal(cosine([1, 0, 0], [1, 0]), 0);
});

const ok = (body) => async () => ({ ok: true, status: 200, json: async () => body });
const status = (n) => async () => ({ ok: false, status: n, json: async () => ({}) });
const oll = { provider: "ollama" };
const api = { provider: "api", baseUrl: "https://p.example/v1", model: "m", apiKey: "SECRET-KEY" };

test("test connection: clear messages for each failure, no key in output", async () => {
  const r1 = await testConnection(oll, { fetchImpl: async () => { throw new Error("ECONNREFUSED"); } });
  assert.equal(r1.ok, false); assert.match(r1.message, /not reachable/i);
  const r2 = await testConnection(oll, { fetchImpl: status(403) });
  assert.match(r2.message, /origins not allowed/i); assert.match(r2.message, /OLLAMA_ORIGINS/);
  const r3 = await testConnection(oll, { fetchImpl: status(404) });
  assert.match(r3.message, /ollama pull nomic-embed-text/);
  const r4 = await testConnection(api, { fetchImpl: status(401) });
  assert.match(r4.message, /Bad key/);
  const r5 = await testConnection(api, { fetchImpl: ok({ data: [{ embedding: [0.1, 0.2, 0.3] }] }) });
  assert.equal(r5.ok, true); assert.equal(r5.dims, 3);
  const r6 = await testConnection({ ...api, apiKey: "" }, { fetchImpl: ok({}) });
  assert.match(r6.message, /API key is required/);
  for (const r of [r1, r2, r3, r4, r5, r6]) assert.ok(!JSON.stringify(r).includes("SECRET-KEY"));
});

test("a request that never answers is aborted at the timeout and reported", async () => {
  assert.equal(TIMEOUT_MS, 15000);
  const hang = (_u, init) => new Promise((_, rej) => init.signal.addEventListener("abort", () => rej(new Error("aborted"))));
  const t0 = Date.now();
  await assert.rejects(embed("x", oll, { fetchImpl: hang, timeoutMs: 50 }), (e) => e instanceof EmbedError && e.kind === "timeout");
  assert.ok(Date.now() - t0 < 1000);
  const r = await testConnection(oll, { fetchImpl: hang, timeoutMs: 30 });
  assert.match(r.message, /did not answer within 15 s/);
});
