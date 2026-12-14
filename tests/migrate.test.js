import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { planMigration, runMigration, MIGRATION_FLAG } from "../lib/migrate.js";
import { enterDemo, exitDemo, NO_DEMO } from "../lib/demo.js";

const src = (f) => readFileSync(new URL("../" + f, import.meta.url), "utf8");
// a stand-in for chrome.storage.local (a plain object, never the real storage)
function area(init = {}) {
  const m = { ...init };
  return { m, async get(keys) { const o = {}; for (const k of [].concat(keys)) if (k in m) o[k] = m[k]; return o; }, async set(p) { Object.assign(m, p); }, async remove(keys) { for (const k of [].concat(keys)) delete m[k]; } };
}
// the dashboard reads these values like this (see main() in dashboard.js)
const readUi = (m) => ({ effects: ("effects" in m ? m.effects : true) !== false, hide: m.hideMine === true });

test("fresh install: Effects ON and Hide OFF, flag set, no theme forced", async () => {
  const a = area();
  await runMigration(a);
  assert.deepEqual(readUi(a.m), { effects: true, hide: false });
  assert.equal(a.m[MIGRATION_FLAG], true);
  assert.ok(!("theme" in a.m));
});

test("an old OFF effects value and an old Hide-ON value are reset exactly once; later user choices are kept", async () => {
  const a = area({ effects: false, hideMine: true, theme: "light", stripLayout: "flow" });
  const first = await runMigration(a);
  assert.deepEqual(readUi(a.m), { effects: true, hide: false });
  assert.deepEqual(first.patch, { effects: true, hideMine: false, [MIGRATION_FLAG]: true });
  // the user now turns Effects OFF and Hide ON
  a.m.effects = false; a.m.hideMine = true;
  const second = await runMigration(a);
  assert.deepEqual(second.patch, {});
  assert.deepEqual(readUi(a.m), { effects: false, hide: true }); // kept
  await runMigration(a); await runMigration(a);
  assert.deepEqual(readUi(a.m), { effects: false, hide: true });
  assert.equal(a.m.stripLayout, "flow"); // unrelated settings untouched
});

test("a stored theme key is removed on every load, whether or not the flag is set", async () => {
  for (const theme of ["light", "dark", null, "pink"]) {
    const a = area({ theme, [MIGRATION_FLAG]: true, effects: false });
    await runMigration(a);
    assert.ok(!("theme" in a.m), String(theme));
    assert.equal(a.m.effects, false); // flag already set: the user's OFF stays
  }
  assert.deepEqual(planMigration({}).remove, []);
  assert.deepEqual(planMigration({ theme: "light", [MIGRATION_FLAG]: true }), { patch: {}, remove: ["theme"] });
});

test("the migration never touches stored pages and runs when the dashboard opens", () => {
  const code = src("lib/migrate.js").replace(/\/\/.*$/gm, "");
  assert.ok(!/indexedDB|openDb|getAllNodes|nodes/.test(code));
  assert.match(src("dashboard.js"), /runMigration\(chrome\.storage\.local\)/);
});

test("no theme toggle, no light theme, no Layout selector (Arc/Loop) anywhere in the page", () => {
  const html = src("dashboard.html"), css = src("dashboard.css"), js = src("dashboard.js");
  assert.ok(!/id="theme"|Switch theme|Switch to light/i.test(html));
  assert.ok(!/id="layoutSel"|id="layoutWrap"|value="arc"|value="loop"|>Layout</.test(html));
  assert.ok(!/data-theme|prefers-color-scheme|color-scheme:\s*light/.test(css));
  assert.ok(!/applyTheme|dataset\.theme|setSettings\(\{\s*theme|layoutSel/.test(js));
  assert.match(js, /getTheme: \(\) => "dark"/);
});

test("Prepare demo and Exit demo never turn Hide on (they only touch source and layout)", () => {
  const e = enterDemo(NO_DEMO, { source: "mine", layout: "flow" });
  assert.deepEqual(Object.keys(e.apply).sort(), ["layout", "source"]);
  assert.ok(!("hide" in e.apply) && !("hideMine" in e.apply));
  assert.deepEqual(Object.keys(exitDemo(e.demo).apply).sort(), ["layout", "source"]);
  const js = src("dashboard.js");
  const prep = js.slice(js.indexOf("const prepare = async"), js.indexOf("const leave = async"));
  assert.ok(prep.length > 200 && !/hide/i.test(prep.replace(/hideMine\s*:\s*false/g, "")), "the Prepare demo code does not mention hide");
});

test("slow drawing never changes the user's Effects setting (it only lowers the draw cost)", () => {
  const strip = src("dashboard-strip.js"), js = src("dashboard.js");
  assert.ok(!/onEffectsOff/.test(strip + js), "the auto-off callback is gone");
  assert.ok(!/Effects were turned off automatically/.test(js + strip));
  // inside safeDraw (the performance code) the effects flag is never assigned and nothing is written to storage
  const safe = strip.slice(strip.indexOf("function safeDraw()"), strip.indexOf("const fxActive"));
  assert.ok(safe.includes("lite = true"));
  assert.ok(!/\beffects\s*=[^=]/.test(safe) && !/setEffects|storage|onEffects/.test(safe), safe);
  // the only places that write the effects setting are the user's own switch and the migration
  const writes = (js.match(/storage\.local\.set\(\{ effects/g) || []).length;
  assert.equal(writes, 1);
  assert.ok(!/storage/.test(strip.replace(/\/\/.*$/gm, "")));
  assert.match(strip, /isLite: \(\) => lite/);
});
