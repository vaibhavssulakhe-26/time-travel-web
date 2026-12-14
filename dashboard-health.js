// Settings drawer > Health check. Probes the browser; all PASS/FAIL/SKIP decisions are in lib/health.js.
import { healthProbe, countData, getEmbeddingKeys, getEmbeddingMap } from "./lib/db.js";
import { getEmbedConfig } from "./lib/settings.js";
import { testConnection, embedKey } from "./lib/embed.js";
import * as H from "./lib/health.js";

const $ = (id) => document.getElementById(id);
const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), ms))]);

async function probeStorage(area) {
  try {
    const k = "__health_" + area;
    await chrome.storage[area].set({ [k]: 1 });
    const got = await chrome.storage[area].get(k);
    await chrome.storage[area].remove(k);
    return { ok: got[k] === 1 };
  } catch { return { ok: false }; }
}

async function probeContent() {
  const self = location.href.split("#")[0];
  const tabs = (await chrome.tabs.query({})).filter((t) => /^https?:/i.test(t.url || "") && !(t.url || "").startsWith(self));
  if (!tabs.length) return { noTab: true };
  tabs.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
  try { const r = await withTimeout(chrome.tabs.sendMessage(tabs[0].id, { type: "ttw-ping" }), 3000); return { ok: !!(r && r.ok) }; }
  catch (e) { return { error: "no content script" }; }
}

export async function runHealth() {
  const out = [];
  const step = async (fn) => { try { out.push(...[].concat(await fn())); } catch (e) { out.push({ id: "x", name: "Check", status: "FAIL", detail: "Check crashed: " + (e && e.message), hint: "Reload the extension." }); } };
  let granted = null;
  try { granted = await chrome.permissions.getAll(); } catch {}
  await step(() => H.evalPermissions(granted));
  await step(async () => { try { return H.evalPing(await withTimeout(chrome.runtime.sendMessage({ type: "ttw-ping" }), 3000)); } catch (e) { return H.evalPing({ error: e && e.message }); } });
  await step(async () => H.evalIdb(await healthProbe()));
  await step(async () => H.evalStorage({ local: await probeStorage("local"), session: await probeStorage("session") }));
  await step(async () => H.evalContentScript(await probeContent()));
  const cfg = await getEmbedConfig();
  await step(async () => H.evalProvider(await testConnection(cfg), cfg.provider === "api" ? "Provider" : "Ollama"));
  await step(async () => { // chat model + cloud key (the assistant code is loaded only here, inside the guard)
    const L = await import("./lib/llm.js");
    const C = await import("./lib/llmconfig.js");
    const chat = await C.getChatConfig();
    if (chat.provider === "cloud") {
      const t = await L.checkCloudKey(chat);
      return [H.evalChatModel(t.ok ? { ok: true, message: `Cloud chat model ${chat.model} configured.` } : t), H.evalCloudChat(true, t)];
    }
    return [H.evalChatModel(await L.checkOllamaChat()), H.evalCloudChat(false)];
  });
  await step(() => [H.evalScreenshotPermission(granted), H.liveCaptureSkipped()]);
  await step(async () => {
    const c = await countData();
    let est = {};
    try { est = (await navigator.storage.estimate()) || {}; } catch {}
    const total = (await getEmbeddingKeys()).size;
    const forModel = (await getEmbeddingMap(embedKey(cfg))).size;
    return H.evalData({ nodes: c.nodes, vectorsTotal: total, vectorsForModel: forModel, usage: est.usage, quota: est.quota, version: chrome.runtime.getManifest().version, chromeMajor: H.chromeMajor(navigator.userAgent), aiOn: cfg.provider === "api" ? !!cfg.apiKey : true });
  });
  return out;
}

export function initHealth() {
  let last = [];
  $("healthRun").addEventListener("click", async () => {
    $("healthRun").disabled = true;
    $("healthSummary").textContent = "Running…";
    const ul = $("healthList");
    ul.textContent = "";
    last = await runHealth();
    for (const x of last) {
      const li = document.createElement("li");
      li.className = "h" + x.status.toLowerCase();
      const b = document.createElement("span"); b.className = "hbadge"; b.textContent = x.status;
      const t = document.createElement("span"); t.textContent = ` ${x.name}: ${x.detail}`;
      li.append(b, t);
      if (x.hint && x.status !== "PASS") { const h = document.createElement("div"); h.className = "hhint"; h.textContent = "Fix: " + x.hint; li.append(h); }
      ul.append(li);
    }
    $("healthSummary").textContent = H.summarize(last).text;
    $("healthCopy").disabled = false;
    $("healthRun").disabled = false;
  });
  $("healthCopy").addEventListener("click", async () => {
    const t = H.formatReport(last);
    try { await navigator.clipboard.writeText(t); $("healthSummary").textContent += " · copied"; }
    catch { $("healthSummary").textContent += " · copy blocked; select the list and press Ctrl+C"; }
  });
}
