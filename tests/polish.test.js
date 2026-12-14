import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { clampToViewport, previewPlacement } from "../lib/hover.js";

const css = readFileSync(new URL("../dashboard.css", import.meta.url), "utf8");
const html = readFileSync(new URL("../dashboard.html", import.meta.url), "utf8");
const inside = (r, b, m) => r.x >= b.x + m - 1e-9 && r.y >= b.y + m - 1e-9 && r.x + r.w <= b.x + b.w - m + 1e-9 && r.y + r.h <= b.y + b.h - m + 1e-9;

test("clampToViewport keeps a rect inside the bounds at every edge and corner", () => {
  const b = { x: 0, y: 0, w: 800, h: 500 };
  for (const [x, y] of [[-50, -50], [790, 490], [790, -20], [-30, 480], [400, 250], [1e6, 1e6], [-1e6, -1e6]]) {
    const r = clampToViewport({ x, y, w: 340, h: 200 }, b, 8);
    assert.ok(inside(r, b, 8), JSON.stringify(r));
    assert.equal(r.w, 340); assert.equal(r.h, 200);
  }
  assert.deepEqual(clampToViewport({ x: 100, y: 100, w: 50, h: 50 }, b, 8), { x: 100, y: 100, w: 50, h: 50 }); // already inside: unchanged
});

test("clampToViewport: oversize rects shrink, bad numbers and tiny bounds are safe, offsets work", () => {
  const r = clampToViewport({ x: 0, y: 0, w: 900, h: 900 }, { w: 300, h: 200 }, 10);
  assert.deepEqual(r, { x: 10, y: 10, w: 280, h: 180 });
  const n = clampToViewport({ x: NaN, y: undefined, w: NaN, h: NaN }, { w: 300, h: 200 }, 8);
  assert.ok(Object.values(n).every(Number.isFinite) && inside(n, { x: 0, y: 0, w: 300, h: 200 }, 8));
  const z = clampToViewport({ x: 5, y: 5, w: 100, h: 100 }, { w: 10, h: 10 }, 8);
  assert.ok(z.w >= 0 && z.h >= 0 && Number.isFinite(z.x));
  const o = clampToViewport({ x: 0, y: 0, w: 50, h: 50 }, { x: 100, y: 100, w: 400, h: 300 }, 8);
  assert.deepEqual([o.x, o.y], [108, 108]);
});

test("a hover card taller than planned (summary shown) still ends up fully visible near every edge", () => {
  const W = 900, H = 520, size = { w: 340, h: 150 };
  for (const rect of [{ x: 0, y: 0, w: 60, h: 40 }, { x: 840, y: 480, w: 60, h: 40 }, { x: 840, y: 0, w: 60, h: 40 }, { x: 0, y: 480, w: 60, h: 40 }, { x: 450, y: 500, w: 20, h: 20 }]) {
    for (const h of [150, 260, 400]) {
      const p = clampToViewport(previewPlacement(rect, W, H, { ...size, h }), { w: W, h: H }, 8);
      assert.ok(inside(p, { x: 0, y: 0, w: W, h: H }, 8), JSON.stringify([rect, h, p]));
    }
  }
});

// ---- contrast (WCAG): body text at least 4.5:1 in both themes
const lum = (hex) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
function vars(block) { const o = {}; for (const m of block.matchAll(/--([a-z-]+):\s*(#[0-9a-f]{6})\b/gi)) o[m[1]] = m[2]; return o; }
const light = vars(css.slice(css.indexOf(":root {"), css.indexOf("}", css.indexOf(":root {"))));
const dark = vars(css.slice(css.indexOf(':root[data-theme="dark"] {'), css.indexOf("}", css.indexOf(':root[data-theme="dark"] {'))));
test("text colours reach 4.5:1 on every surface in the light and dark themes", () => {
  for (const [name, t] of [["light", light], ["dark", dark]]) {
    for (const fg of ["ink", "ink-dim", "teal", "accent", "bad", "ok"]) for (const bg of ["bg", "panel", "card"]) {
      assert.ok(ratio(t[fg], t[bg]) >= 4.5, `${name}: --${fg} on --${bg} = ${ratio(t[fg], t[bg]).toFixed(2)}`);
    }
  }
});

test("every icon-only button has an accessible name", () => {
  for (const m of html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)) {
    const text = m[2].replace(/<svg[\s\S]*?<\/svg>/g, "").replace(/<[^>]+>/g, "").replace(/&[a-z#0-9]+;/gi, "").trim();
    if (!text && !/\bhidden\b/.test(m[1])) assert.match(m[1], /aria-label="[^"]+"|aria-labelledby="[^"]+"/, "icon-only button without a name: " + m[1].slice(0, 80));
  }
  for (const id of ["viewStrip", "viewTree", "assistBtn", "gear", "theme"]) assert.match(html, new RegExp(`id="${id}"[^>]*aria-label="[^"]+"`));
});

test("responsive: breakpoints for 1024 and 768 exist, the detail panel stacks, the drawer fits", () => {
  assert.match(css, /@media \(max-width: 1024px\)[^{]*\{[^}]*main\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s*260px/);
  assert.match(css, /@media \(max-width: 760px\)[^{]*\{\s*main\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\);[^}]*grid-template-rows:\s*minmax\(0,\s*1fr\)\s*auto/);
  assert.match(css, /header\s*\{[^}]*flex-wrap:\s*wrap/);
  assert.match(css, /@media \(max-width: 760px\)\s*\{\s*\.drawer\s*\{\s*width:\s*100vw/);
});

test("focus, reduced motion, Effects and hidden-tab rules exist", () => {
  assert.match(css, /button:focus-visible/);
  assert.match(css, /summary:focus-visible[^{]*\{[^}]*outline/);
  assert.match(css, /prefers-reduced-motion: reduce\)\s*\{\s*\*\s*\{[^}]*animation:\s*none/);
  assert.match(css, /\.noFx[^{]*\{[^}]*animation:\s*none/);
  assert.match(css, /\.tabHidden[^{]*\{[^}]*animation-play-state:\s*paused/);
  const js = readFileSync(new URL("../dashboard.js", import.meta.url), "utf8");
  assert.match(js, /toggle\("noFx"/); assert.match(js, /toggle\("tabHidden"/);
  const strip = readFileSync(new URL("../dashboard-strip.js", import.meta.url), "utf8");
  assert.match(strip, /document\.hidden/); assert.match(strip, /prefers-reduced-motion/);
});

test("Esc closes the settings drawer, the assistant, the compare panel and the hover card", () => {
  const read = (f) => readFileSync(new URL("../" + f, import.meta.url), "utf8");
  assert.match(read("dashboard.js"), /Escape"[^;]*!drawer\.hidden/);
  assert.match(read("dashboard.js"), /Escape"[^;]*assistPanel/);
  assert.match(read("dashboard-compare.js"), /Escape/);
  assert.match(read("dashboard-hover.js"), /Escape/);
});
