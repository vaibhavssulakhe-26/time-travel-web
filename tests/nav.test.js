import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { LAYOUT_OPTIONS, migrateLayout, normalizeLayout, DEFAULT_LAYOUT } from "../lib/layout.js";
import { VIEW_BUTTONS, VIEWS, pressedFor, listChipVisible, normalizeView } from "../lib/views.js";

const html = readFileSync(new URL("../dashboard.html", import.meta.url), "utf8");
const css = readFileSync(new URL("../dashboard.css", import.meta.url), "utf8");

test("a saved line layout becomes flow; unknown values use the default; others are kept", () => {
  assert.equal(migrateLayout("line"), "flow");
  assert.equal(normalizeLayout("line"), "flow");
  assert.equal(migrateLayout("flow"), "flow");
  for (const m of ["arc", "loop", "line"]) assert.equal(migrateLayout(m), "flow"); // removed layouts migrate silently
  for (const m of ["zig", "", null, undefined, 5, "LINE"]) assert.equal(migrateLayout(m), DEFAULT_LAYOUT);
  assert.equal(DEFAULT_LAYOUT, "flow");
});

test("layout options: Flow only, no line/arc/loop, Flow tip text", () => {
  assert.deepEqual(LAYOUT_OPTIONS.map((o) => o.id), ["flow"]);
  assert.ok(!LAYOUT_OPTIONS.some((o) => /line/i.test(o.id) || /^line$/i.test(o.label)));
  assert.equal(LAYOUT_OPTIONS[0].tip, "Flow: a time line that branches into arcs");
  // the real select in the page offers exactly these options
  const sel = html.slice(html.indexOf('id="layoutSel"'), html.indexOf("</select>", html.indexOf('id="layoutSel"')));
  assert.deepEqual([...sel.matchAll(/<option value="([a-z]+)"/g)].map((m) => m[1]), ["flow"]);
  assert.match(sel, /title="Flow: a time line that branches into arcs"/);
});

test("view buttons: ids, labels and tooltip text match the page", () => {
  assert.deepEqual(VIEW_BUTTONS.map((b) => b.id), ["viewStrip", "viewTree"]);
  assert.equal(VIEW_BUTTONS[0].tip, "Strip view: your browsing as a time ribbon");
  assert.equal(VIEW_BUTTONS[1].tip, "Tree view: your pages as a branching tree");
  for (const b of VIEW_BUTTONS) {
    const tag = html.match(new RegExp(`<button[^>]*id="${b.id}"[^>]*>`))[0];
    assert.ok(tag.includes(`data-tip="${b.tip}"`), b.id + " data-tip");
    assert.ok(tag.includes(`aria-label="${b.tip}"`), b.id + " aria-label");
    assert.ok(tag.includes('type="button"'), "keyboard-focusable button");
  }
  assert.ok(!html.includes('id="viewList"'), "no List button in the header");
  assert.ok(!/>\s*(Strip|Tree)\s*</.test(html.slice(html.indexOf('class="seg"'), html.indexOf('id="treeTools"'))), "icons, not words");
  assert.ok(/<svg[\s\S]*<\/svg>/.test(html.slice(html.indexOf('id="viewStrip"'), html.indexOf('id="viewTree"'))));
  assert.match(css, /\.tip:hover::after, \.tip:focus-visible::after/);
});

test("highlight: one icon at a time, none while the List view is open", () => {
  assert.deepEqual(pressedFor("strip"), { viewStrip: true, viewTree: false });
  assert.deepEqual(pressedFor("tree"), { viewStrip: false, viewTree: true });
  assert.deepEqual(pressedFor("list"), { viewStrip: false, viewTree: false });
});

test("List view chip is visible only in the List view, and hidden really hides it", () => {
  assert.equal(listChipVisible("list"), true);
  for (const v of ["strip", "tree", "bogus"]) assert.equal(listChipVisible(v), false);
  assert.match(html.match(/<button[^>]*id="listChip"[^>]*>/)[0], /\shidden[\s>]/);
  assert.match(css, /\.chip\[hidden\]\s*\{\s*display:\s*none/);
  assert.deepEqual(VIEWS, ["strip", "tree", "list"]);
  assert.equal(normalizeView("list"), "list");
  assert.equal(normalizeView("x"), "strip");
  assert.ok(html.includes('id="openList"') && html.includes("Open List view"));
});
