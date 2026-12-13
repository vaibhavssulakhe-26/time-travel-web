// Glowing ring that follows the pointer. The native cursor stays visible.
// Off for touch and prefers-reduced-motion. Moved with transform only.
export function initCursor({ isOverCard }) {
  const ring = document.getElementById("cursorRing");
  const mq = matchMedia("(prefers-reduced-motion: reduce)");
  const coarse = matchMedia("(pointer: coarse)");
  if (!ring) return;
  const HOVER = "button, a, summary, input, textarea, label, .card, #list li, .result";
  document.addEventListener("pointermove", (e) => {
    if (mq.matches || coarse.matches || e.pointerType === "touch") { ring.classList.remove("on"); return; }
    ring.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`;
    ring.classList.add("on");
    const over = !!(e.target.closest && e.target.closest(HOVER)) || (isOverCard && isOverCard(e));
    ring.classList.toggle("grow", over);
  }, { passive: true });
  document.documentElement.addEventListener("pointerleave", () => ring.classList.remove("on", "grow"));
  document.addEventListener("visibilitychange", () => { if (document.hidden) ring.classList.remove("on", "grow"); });
}
