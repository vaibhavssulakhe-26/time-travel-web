import test from "node:test";
import assert from "node:assert/strict";

// Fake chrome.storage.local: proves settings round-trip through the real lib/settings.js.
const mem = {};
globalThis.chrome = { storage: { local: {
  async get(d) { if (typeof d === "string") return { [d]: mem[d] }; if (Array.isArray(d)) return Object.fromEntries(d.map((k) => [k, mem[k]])); const o = { ...d }; for (const k of Object.keys(d)) if (k in mem) o[k] = mem[k]; return o; },
  async set(o) { Object.assign(mem, o); },
} } };
const { getSettings, setSettings, getEmbedConfig, setEmbedConfig } = await import("../lib/settings.js");

test("recording, exclude list and provider persist and read back", async () => {
  assert.deepEqual(await getSettings(), { paused: false, excludeUser: [], trackingMode: "light", activeSession: null });
  await setSettings({ paused: true, excludeUser: ["a.com"] });
  assert.deepEqual(await getSettings(), { paused: true, excludeUser: ["a.com"], trackingMode: "light", activeSession: null });
  await setEmbedConfig({ provider: "api", baseUrl: "https://p/v1", model: "m", apiKey: "k" });
  assert.deepEqual(await getEmbedConfig(), { provider: "api", baseUrl: "https://p/v1", model: "m", apiKey: "k" });
});
test("junk stored values fall back to safe defaults", async () => {
  mem.theme = "pink"; mem.excludeUser = "nope"; mem.embedProvider = "evil";
  const s = await getSettings();
  assert.ok(!("theme" in s)); assert.deepEqual(s.excludeUser, []); // a stale theme value is ignored
  assert.equal((await getEmbedConfig()).provider, "ollama");
});
