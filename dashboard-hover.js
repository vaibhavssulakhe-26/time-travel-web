// Hover preview: a larger card with thumbnail, title, snippet and a "Jump back here" button.
// Shown for hovered cards and dots, and for the focused card while the canvas has keyboard focus.
// It sits right after the canvas in the tab order, so the button is keyboard reachable.
import { previewPlacement, clampToViewport } from "./lib/hover.js";

const $ = (id) => document.getElementById(id);

export function initHover({ stage, getNode, getShot, openPage }) {
  const card = $("hoverCard"), img = $("hcThumb");
  let shownId = null, url = null, hideTimer = 0, token = 0;

  function revoke() { if (url) { URL.revokeObjectURL(url); url = null; } img.hidden = true; img.removeAttribute("src"); }
  function hideNow() {
    clearTimeout(hideTimer); hideTimer = 0;
    token++; shownId = null; card.hidden = true; revoke();
  }
  function hide(delay = 220) { // small delay so the pointer can travel from the card to this preview
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => { if (card.matches(":hover") || card.contains(document.activeElement)) return; hideNow(); }, delay);
  }
  function show(id, rect) {
    const n = getNode(id);
    if (!n) return hideNow();
    clearTimeout(hideTimer); hideTimer = 0;
    if (shownId !== id) { $("hcSumBox").hidden = true; $("hcSumBox").textContent = ""; }
    $("hcTitle").textContent = n.title || n.url;
    $("hcSnippet").textContent = n.snippet || (n.sample ? "Sample page (invented demo data)." : n.imported ? "Imported from Chrome history (title and address only)." : "(no text captured)");
    card.hidden = false;
    const W = stage.clientWidth, H = stage.clientHeight;
    const w = Math.min(340, W - 16);
    card.style.width = `${w}px`;
    const h = card.offsetHeight || 150; // the real height (a summary makes the card taller)
    const pl = clampToViewport(previewPlacement(rect, W, H, { w, h }), { w: W, h: H }, 8);
    card.style.left = `${pl.x}px`; card.style.top = `${pl.y}px`; card.style.width = `${pl.w}px`;
    if (shownId !== id) {
      shownId = id; revoke();
      const my = ++token;
      if (n.hasShot) getShot(id).then((blob) => {
        if (!blob || my !== token) return;
        url = URL.createObjectURL(blob); img.src = url; img.hidden = false;
      }).catch(() => {});
    }
  }
  // The card grows when the thumbnail or a summary appears: keep it inside the stage whenever its size changes.
  if (typeof ResizeObserver === "function") {
    new ResizeObserver(() => {
      if (card.hidden) return;
      const p = clampToViewport({ x: card.offsetLeft, y: card.offsetTop, w: card.offsetWidth, h: card.offsetHeight }, { w: stage.clientWidth, h: stage.clientHeight }, 8);
      card.style.left = `${p.x}px`; card.style.top = `${p.y}px`;
    }).observe(card);
  }
  $("hcJump").addEventListener("click", () => { if (shownId) openPage(shownId); });
  card.addEventListener("pointerleave", () => hide(120));
  card.addEventListener("pointerenter", () => { clearTimeout(hideTimer); hideTimer = 0; });
  card.addEventListener("focusout", (e) => { if (!card.contains(e.relatedTarget)) hide(150); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !card.hidden) { hideNow(); } });

  return { show, hide, hideNow, isShown: () => !card.hidden, current: () => shownId };
}
