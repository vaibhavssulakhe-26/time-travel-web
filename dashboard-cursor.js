// Custom cursor: a small glowing dot (exact position), a soft ring that follows with a short lag, and a fainter trailing ring.
// The native cursor stays visible. Off for touch and prefers-reduced-motion. Moved with transform only; one rAF loop that
// runs only while something is still moving, and not at all while the tab is hidden.
import { dampTo } from "./lib/pointer.js";

export function initCursor({ isOverCard }) {
  const ring = document.getElementById("cursorRing");
  const dot = document.getElementById("cursorDot");
  const trail = document.getElementById("cursorTrail");
  const mq = matchMedia("(prefers-reduced-motion: reduce)");
  const coarse = matchMedia("(pointer: coarse)");
  if (!ring) return;
  const HOVER = "button, a, summary, input, textarea, label, select, .card, .bubble, #list li, .result";
  const t = { x: 0, y: 0 }, r = { x: 0, y: 0 }, tr = { x: 0, y: 0 };
  let raf = 0, last = 0, seen = false;
  const put = (el, p) => { if (el) el.style.transform = `translate(${p.x}px, ${p.y}px)`; };
  function frame(now) {
    raf = 0;
    const dt = (now - last) / 1000; last = now;
    r.x = dampTo(r.x, t.x, dt, 16); r.y = dampTo(r.y, t.y, dt, 16);
    tr.x = dampTo(tr.x, t.x, dt, 7); tr.y = dampTo(tr.y, t.y, dt, 7);
    put(ring, r); put(trail, tr);
    if (!document.hidden && (r.x !== t.x || r.y !== t.y || tr.x !== t.x || tr.y !== t.y)) raf = requestAnimationFrame(frame);
  }
  const off = () => { for (const el of [ring, dot, trail]) if (el) el.classList.remove("on", "grow", "card"); };
  document.addEventListener("pointermove", (e) => {
    if (mq.matches || coarse.matches || e.pointerType === "touch") { off(); return; }
    t.x = e.clientX; t.y = e.clientY;
    if (!seen) { r.x = tr.x = t.x; r.y = tr.y = t.y; seen = true; }
    put(dot, t);
    for (const el of [ring, dot, trail]) if (el) el.classList.add("on");
    const target = e.target.closest ? e.target.closest(HOVER) : null;
    const card = !!(target && target.matches && target.matches(".card, .bubble")) || (isOverCard && isOverCard(e));
    const over = !!target || card;
    for (const el of [ring, dot, trail]) if (el) { el.classList.toggle("grow", over); el.classList.toggle("card", card); }
    if (!raf && !document.hidden) { last = performance.now(); raf = requestAnimationFrame(frame); }
  }, { passive: true });
  document.documentElement.addEventListener("pointerleave", off);
  document.addEventListener("visibilitychange", () => { if (document.hidden) { off(); if (raf) { cancelAnimationFrame(raf); raf = 0; } } });
}
