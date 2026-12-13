import test from "node:test";
import assert from "node:assert/strict";
import { buildRequest, parseEmbedding, classifyStatus, messageFor, validateApiConfig, embedKey, providerId, activeModel } from "../lib/embed.js";

const api = { provider: "api", baseUrl: "https://p.example/v1/", model: "emb-1", apiKey: "SECRET-KEY-123" };
const oll = { provider: "ollama", baseUrl: "", model: "", apiKey: "" };

test("ollama request", () => {
  const r = buildRequest(oll, "hello");
  assert.equal(r.url, "http://127.0.0.1:11434/api/embed");
  assert.deepEqual(JSON.parse(r.body), { model: "nomic-embed-text", input: "hello" });
  assert.equal(r.headers.Authorization, undefined);
});
test("api request: key only in Authorization header, never in url/body", () => {
  const r = buildRequest(api, "hello");
  assert.equal(r.url, "https://p.example/v1/embeddings");
  assert.equal(r.headers.Authorization, "Bearer SECRET-KEY-123");
  assert.ok(!r.url.includes("SECRET") && !r.body.includes("SECRET"));
  assert.deepEqual(JSON.parse(r.body), { model: "emb-1", input: "hello" });
});
test("input is truncated", () => {
  assert.ok(JSON.parse(buildRequest(oll, "x".repeat(5000)).body).input.length <= 820);
});
test("response parsing for both shapes", () => {
  assert.deepEqual([...parseEmbedding("ollama", { embeddings: [[1, 2]] })], [1, 2]);
  assert.deepEqual([...parseEmbedding("api", { data: [{ embedding: [3, 4] }] })], [3, 4]);
  assert.equal(parseEmbedding("api", { embeddings: [[1]] }), null);
  assert.equal(parseEmbedding("ollama", {}), null);
});
test("status classification and messages (403 ollama, 401/429 api)", () => {
  assert.equal(classifyStatus("ollama", 403), "blocked");
  assert.equal(messageFor("blocked", "ollama"), "Ollama is blocking the extension. Set OLLAMA_ORIGINS for chrome-extension://* and restart Ollama.");
  assert.equal(messageFor("offline", "ollama"), "AI search offline, using keyword search");
  assert.equal(classifyStatus("api", 401), "auth");
  assert.equal(classifyStatus("api", 429), "ratelimit");
  assert.match(messageFor("auth", "api"), /401/);
  assert.match(messageFor("ratelimit", "api"), /429/);
  assert.equal(classifyStatus("ollama", 404), "model");
  assert.equal(classifyStatus("api", 500), "http");
  for (const k of ["auth", "ratelimit", "offline", "model", "http", "config"]) assert.ok(!messageFor(k, "api", "x").includes("SECRET"));
});
test("api config validation", () => {
  assert.equal(validateApiConfig(api), null);
  assert.match(validateApiConfig({ ...api, baseUrl: "" }), /Base URL/);
  assert.match(validateApiConfig({ ...api, baseUrl: "http://evil.example/v1" }), /https/);
  assert.equal(validateApiConfig({ ...api, baseUrl: "http://localhost:8080/v1" }), null);
  assert.match(validateApiConfig({ ...api, baseUrl: "https://u:p@x.example/v1" }), /credentials/);
  assert.match(validateApiConfig({ ...api, model: " " }), /Model/);
  assert.match(validateApiConfig({ ...api, apiKey: "" }), /key/);
});
test("embedKey separates providers, base URLs and models; key never included", () => {
  assert.equal(embedKey(oll), "ollama|nomic-embed-text");
  assert.equal(embedKey(api), "api:https://p.example/v1|emb-1");
  assert.notEqual(embedKey(api), embedKey({ ...api, model: "emb-2" }));
  assert.notEqual(embedKey(api), embedKey({ ...api, baseUrl: "https://q.example/v1" }));
  assert.equal(embedKey(api), embedKey({ ...api, apiKey: "other" }));
  assert.ok(!embedKey(api).includes("SECRET") && !providerId(api).includes("SECRET") && !activeModel(api).includes("SECRET"));
});
