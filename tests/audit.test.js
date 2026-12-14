import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const manifest = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8"));
function walk(dir, out = []) {
  for (const f of readdirSync(dir)) {
    if (["node_modules", ".git", "tests", "tools", "design-refs", "icons"].includes(f)) continue;
    const p = join(dir, f);
    statSync(p).isDirectory() ? walk(p, out) : out.push(p);
  }
  return out;
}
const files = walk(root);
const js = files.filter((f) => f.endsWith(".js"));
const text = (f) => readFileSync(f, "utf8");
const rel = (f) => f.slice(root.length);

test("manifest asks for the minimum permissions, no incognito, strict CSP", () => {
  assert.deepEqual([...manifest.permissions].sort(), ["storage", "tabs", "webNavigation"]);
  assert.deepEqual(manifest.optional_permissions, ["history"]);
  assert.deepEqual(manifest.host_permissions, ["http://*/*", "https://*/*", "https://identitytoolkit.googleapis.com/*", "https://securetoken.googleapis.com/*", "https://firestore.googleapis.com/*"]); // the last three: optional cloud sync (Firebase REST)
  assert.ok(!JSON.stringify(manifest).includes("<all_urls>"));
  assert.equal(manifest.incognito, "not_allowed");
  const csp = manifest.content_security_policy.extension_pages;
  assert.match(csp, /script-src 'self'/);
  assert.match(csp, /object-src 'none'/);
  assert.ok(!/unsafe-eval|unsafe-inline|wasm-unsafe/.test(csp));
  const scriptSrc = csp.split(";").find((d) => d.trim().startsWith("script-src"));
  assert.ok(!/https?:|\*/.test(scriptSrc), "no remote script origins");
});

test("every permission in use is declared and unused ones are absent", () => {
  const all = js.map(text).join("\n");
  assert.ok(!/chrome\.scripting/.test(all));
  assert.ok(!/chrome\.alarms|chrome\.cookies|chrome\.downloads|chrome\.bookmarks/.test(all));
  assert.ok(/chrome\.history\./.test(all) && /permissions\.request/.test(all));
});

test("HTML pages have no inline scripts, inline handlers or remote assets", () => {
  for (const f of files.filter((x) => x.endsWith(".html"))) {
    const t = text(f);
    for (const m of t.matchAll(/<script\b([^>]*)>/gi)) assert.match(m[1], /\bsrc="[^"h][^"]*"/, rel(f) + ": script must be a local file");
    assert.ok(!/<script\b[^>]*>\s*[^<\s]/i.test(t), rel(f) + ": inline script");
    assert.ok(!/\son[a-z]+\s*=/i.test(t), rel(f) + ": inline handler");
    assert.ok(!/(src|href)="https?:\/\//i.test(t), rel(f) + ": remote asset");
  }
  for (const f of files.filter((x) => x.endsWith(".css"))) assert.ok(!/url\(\s*['"]?https?:|@import\s+url\(?['"]?https?:/i.test(text(f)), rel(f) + ": remote css");
});

test("network calls exist only for the configured provider (and local data: URLs)", () => {
  const net = /\b(fetch\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource|importScripts)/;
  for (const f of js) {
    text(f).split("\n").forEach((line, i) => {
      if (!net.test(line) || /^\s*\/\//.test(line)) return;
      const ok = rel(f) === "lib/embed.js" || rel(f) === "lib/cloud.js" || rel(f) === "lib/llm.js" // lib/cloud.js = optional, consent-gated Firebase sync; provider calls (Ollama or the user's API; llm.js = optional chat provider)
        || /fetch\((dataUrl|u)\)/.test(line); // decode a local data: URL
      assert.ok(ok, `${rel(f)}:${i + 1}: unexpected network call: ${line.trim()}`);
    });
  }
  assert.ok(!js.some((f) => /\beval\(|new Function\(/.test(text(f))), "no eval");
});

test("console output never mentions keys, page text, urls or titles", () => {
  const bad = /apiKey|Authorization|Bearer|snippet|\.title|\.url|\bvec\b|embedApiKey/;
  for (const f of js) text(f).split("\n").forEach((line, i) => {
    if (/console\.(log|warn|error|info|debug)/.test(line)) assert.ok(!bad.test(line), `${rel(f)}:${i + 1}: ${line.trim()}`);
  });
});

test("no secrets are committed in source files", () => {
  for (const f of files.filter((x) => /\.(js|json|html|md|css)$/.test(x))) {
    const t = text(f);
    assert.ok(!/\bsk-[A-Za-z0-9]{16,}/.test(t), rel(f) + ": looks like an API key");
    assert.ok(!/AIza[0-9A-Za-z_-]{20,}/.test(t), rel(f) + ": looks like a Google key");
    assert.ok(!/-----BEGIN [A-Z ]*PRIVATE KEY/.test(t), rel(f));
  }
});
