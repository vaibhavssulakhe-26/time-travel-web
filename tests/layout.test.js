import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("../dashboard.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const html = readFileSync(new URL("../dashboard.html", import.meta.url), "utf8");

// All declarations of rules whose selector list contains exactly `sel` (ignores @media blocks' own headers).
function decls(sel) {
  let out = "";
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const sels = m[1].split(",").map((x) => x.trim());
    if (sels.includes(sel)) out += m[2] + ";";
  }
  return out;
}

test("the app shell fits the viewport and never scrolls", () => {
  assert.match(decls("html"), /overflow:\s*hidden/);
  assert.match(decls("body"), /overflow:\s*hidden/);
  assert.match(decls("body"), /height:\s*100dvh/);
  assert.match(decls("body"), /height:\s*100vh/); // fallback for older engines
  assert.match(decls("body"), /grid-template-rows:\s*auto minmax\(0,\s*1fr\) auto auto/);
});

test("main is a clipped single row, so content can never make the page taller", () => {
  const d = decls("main");
  assert.match(d, /overflow:\s*hidden/);
  assert.match(d, /grid-template-rows:\s*minmax\(0,\s*1fr\)/);
  assert.match(d, /min-height:\s*0/);
});

test("inner regions scroll on their own", () => {
  assert.match(decls("#detail"), /overflow:\s*auto/);
  assert.match(decls("#listView"), /overflow:\s*auto/);
  assert.match(decls(".drawer"), /overflow:\s*auto/);
  assert.match(decls(".drawer"), /position:\s*fixed/);
});

test("every direct child of body is either part of the layout or taken out of the flow (position: fixed)", () => {
  const body = html.slice(html.indexOf("<body>") + 6, html.indexOf("</body>"));
  const top = [];
  let depth = 0;
  for (const m of body.matchAll(/<(\/?)([a-z0-9]+)([^>]*?)(\/?)>/gi)) {
    const [, close, tag, attrs, self] = m;
    const voidTag = /^(meta|link|input|br|img|hr|path|circle|rect)$/i.test(tag);
    if (close) { depth--; continue; }
    if (depth === 0 && tag.toLowerCase() !== "script") top.push({ tag: tag.toLowerCase(), id: (attrs.match(/\bid="([^"]+)"/) || [])[1], cls: ((attrs.match(/\bclass="([^"]+)"/) || [])[1] || "").split(/\s+/) });
    if (!voidTag && !self) depth++;
  }
  const inFlow = new Set(["header", "main", "footer"]);
  assert.ok(top.length >= 8);
  for (const el of top) {
    if (inFlow.has(el.tag)) continue;
    if (el.id === "welcome") { assert.match(decls(".welcome"), /padding/); assert.match(css, /\.welcome\[hidden\]\s*\{\s*display:\s*none/); continue; } // shown only on an empty archive
    const fixed = (el.id && /position:\s*fixed/.test(decls("#" + el.id))) || el.cls.some((c) => c && /position:\s*fixed/.test(decls("." + c)));
    assert.ok(fixed, `<${el.tag}${el.id ? " #" + el.id : ""}> is a body child outside the layout rows and must be position: fixed`);
  }
});

test("the pointer ring is fixed, non-interactive and adds no height", () => {
  const d = decls("#cursorRing");
  assert.match(d, /position:\s*fixed/);
  assert.match(d, /pointer-events:\s*none/);
});

test("the detail panel and the search footer are still part of the shell", () => {
  assert.match(html, /<aside id="detail"/);
  assert.match(html, /<footer id="searchSlot"/);
  assert.match(html, /id="indexStatus"/);
});

test("body is clipped (focus/scrollIntoView cannot shift the shell) and a scroll guard resets the page", () => {
  assert.match(decls("body"), /overflow:\s*clip/);
  const js = readFileSync(new URL("../dashboard.js", import.meta.url), "utf8");
  assert.match(js, /addEventListener\("scroll"[\s\S]{0,120}scrollTo\(0, 0\)/);
});
