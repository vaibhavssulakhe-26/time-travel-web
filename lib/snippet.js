// Pure snippet helpers (the DOM walk itself lives in content.js).
export const SNIPPET_MAX = 600;

export function cleanSnippet(text, max = SNIPPET_MAX) {
  const t = String(text || "").replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const sp = cut.lastIndexOf(" ");
  return (sp > max * 0.7 ? cut.slice(0, sp) : cut).trim();
}
