import test from "node:test";
import assert from "node:assert/strict";
import { TIERS, INTEGRATIONS, STATUS_IDS, PROTOTYPE_NOTE, PRICE_TEXT, badgeText, renderPlans } from "../lib/plans.js";

// A minimal DOM: just enough for renderPlans.
function fakeDoc() {
  const mk = (tag) => ({ tag, className: "", title: "", kids: [], append(...k) { this.kids.push(...k); }, replaceChildren() { this.kids = []; } });
  return { createElement: mk, createTextNode: (t) => ({ text: String(t) }) };
}
const textOf = (n) => (n.text !== undefined ? n.text : (n.kids || []).map(textOf).join(""));
const walk = (n, f) => { f(n); (n.kids || []).forEach((k) => walk(k, f)); };

test("the config has no prices, currency amounts or billing periods", () => {
  const blob = JSON.stringify({ TIERS, INTEGRATIONS });
  assert.ok(!/\d\s*[$€£¥₹]|[$€£¥₹]\s*\d/.test(blob), "currency amount");
  assert.ok(!/per\s+(month|year|user|seat)|\/\s*(mo|month|yr|year)\b|monthly|yearly|annual/i.test(blob), "billing period");
  assert.ok(!/\b\d+(\.\d+)?\s*(usd|eur|gbp|inr)\b/i.test(blob));
  for (const t of TIERS) assert.equal(t.price, PRICE_TEXT);
  assert.equal(PRICE_TEXT, "Pricing to be decided");
});

test("three tiers with the agreed features; only Free is available", () => {
  assert.deepEqual(TIERS.map((t) => t.name), ["Free", "Premium", "Institution / Enterprise"]);
  assert.deepEqual(TIERS.map((t) => t.status), ["available", "planned", "planned"]);
  assert.equal(TIERS[0].features.length, 3);
  assert.deepEqual(TIERS[1].features, ["Advanced AI search", "Long-term cloud backup", "Cross-device sync", "Advanced research organization"]);
  assert.equal(TIERS[2].features.length, 5);
});

test("integrations: the agreed list and statuses", () => {
  const m = Object.fromEntries(INTEGRATIONS.map((i) => [i.name, i.status]));
  assert.deepEqual(m, {
    "Google Chrome": "available", "Ollama local AI": "optional", "Firebase auth and cloud sync": "optional", Perplexity: "planned",
    "Microsoft Edge": "planned", "Google Workspace": "planned", Notion: "planned", "ChatGPT / Claude connector": "planned",
  });
});

test("every status is in the allowed set", () => {
  assert.deepEqual([...STATUS_IDS].sort(), ["available", "optional", "planned"]);
  for (const x of [...TIERS, ...INTEGRATIONS]) assert.ok(STATUS_IDS.includes(x.status), x.name);
  for (const t of TIERS) assert.ok(["available", "planned"].includes(t.status));
});

test("nothing planned is rendered as available (and unknown statuses fall back to Planned)", () => {
  assert.equal(badgeText("planned"), "Planned");
  assert.equal(badgeText("bogus"), "Planned");
  assert.equal(badgeText(undefined), "Planned");
  const root = fakeDoc().createElement("div");
  renderPlans(root, fakeDoc());
  const rows = [];
  walk(root, (n) => { if (n.tag === "li" || (n.tag === "div" && n.className === "planHead")) rows.push(n); });
  const find = (name) => rows.find((r) => textOf(r).startsWith(name));
  for (const it of [...TIERS, ...INTEGRATIONS].filter((x) => x.status === "planned")) {
    const row = find(it.name);
    assert.ok(row, it.name);
    const t = textOf(row);
    assert.match(t, /Planned/);
    assert.ok(!/Available/.test(t), it.name + " must not look available");
    let cls = ""; walk(row, (n) => { if (n.tag === "span") cls = n.className; });
    assert.match(cls, /planned/); assert.ok(!/available/.test(cls));
  }
  assert.match(textOf(find("Free")), /Available/);
});

test("the section shows the prototype note and 'Pricing to be decided', as plain text nodes", () => {
  const root = fakeDoc().createElement("div");
  renderPlans(root, fakeDoc());
  const all = textOf(root);
  assert.ok(all.includes("Hackathon prototype: no payment, no licence enforcement. All features are open."));
  assert.equal(PROTOTYPE_NOTE, "Hackathon prototype: no payment, no licence enforcement. All features are open.");
  assert.equal((all.match(/Pricing to be decided/g) || []).length, 3);
});

test("no real feature is gated by a tier (no code reads the tier list)", async () => {
  const { readdirSync, readFileSync } = await import("node:fs");
  const root = new URL("..", import.meta.url).pathname;
  const files = [...readdirSync(root), ...readdirSync(root + "lib").map((f) => "lib/" + f)].filter((f) => f.endsWith(".js"));
  for (const f of files) {
    if (f === "lib/plans.js") continue;
    const t = readFileSync(root + f, "utf8");
    if (/plans\.js/.test(t)) assert.equal(f, "dashboard.js", f + " must not import the plans config"); // only the Settings section renders it
  }
});
