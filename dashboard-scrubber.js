// Timeline scrubber under the Strip. DOM glue only; the maths is in lib/scrubber.js.
import { scrubberModel, posToFrac, fracToIndex, xToFrac, fracToX, markerLabel, labelEvery } from "./lib/scrubber.js";

const $ = (id) => document.getElementById(id);
const PAD = 8;
const fmt = (t) => new Date(t).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" });

export function initScrubber({ goToIndex }) {
  const track = $("scrTrack"), handle = $("scrHandle");
  let model = scrubberModel([]);
  let nodes = [];
  let pos = 0;
  let dragging = false;

  const place = (el, frac) => { el.style.left = `${fracToX(frac, track.clientWidth || 1, PAD)}px`; };

  function layout() {
    $("scrMarks").textContent = "";
    $("scrNodes").textContent = "";
    $("scrTicks").textContent = "";
    const every = labelEvery(model.markers.length, track.clientWidth);
    model.markers.forEach((m, k) => {
      if (k % every === 0) { // hour, day or week label, spaced so labels never touch
        const l = document.createElement("span");
        l.className = "scrTick";
        l.textContent = markerLabel(model.unit, m.t);
        place(l, m.frac);
        $("scrTicks").append(l);
      }
      const d = document.createElement("div");
      d.className = "scrMark" + (model.unit === "week" ? " week" : "");
      place(d, m.frac);
      $("scrMarks").append(d);
    });
    for (const f of model.nodeFracs) {
      const d = document.createElement("div");
      d.className = "scrNode";
      place(d, f);
      $("scrNodes").append(d);
    }
    show();
  }
  function show() {
    place(handle, posToFrac(model, pos));
    const i = nodes.length ? Math.round(Math.max(0, Math.min(nodes.length - 1, pos))) : -1;
    const n = i >= 0 ? nodes[i] : null;
    $("scrMin").textContent = nodes.length ? `Oldest: ${fmt(model.min)}` : "";
    $("scrMax").textContent = nodes.length ? `Newest: ${fmt(model.max)}` : "";
    $("scrFocus").textContent = n ? `${fmt(n.time)} · ${n.title || n.url}` : "No pages";
    track.setAttribute("aria-valuemax", String(Math.max(0, nodes.length - 1)));
    track.setAttribute("aria-valuenow", String(Math.max(0, i)));
    track.setAttribute("aria-valuetext", n ? `${fmt(n.time)}, page ${i + 1} of ${nodes.length}` : "no pages");
  }

  const idxAt = (e) => fracToIndex(model, xToFrac(e.clientX - track.getBoundingClientRect().left, track.clientWidth, PAD));
  track.addEventListener("pointerdown", (e) => {
    if (!nodes.length || e.button !== 0) return;
    dragging = true;
    track.setPointerCapture(e.pointerId);
    goToIndex(idxAt(e), false); // click: a short ease
  });
  track.addEventListener("pointermove", (e) => { if (dragging) goToIndex(idxAt(e), true); });
  const end = () => { dragging = false; };
  track.addEventListener("pointerup", end);
  track.addEventListener("pointercancel", end);
  track.addEventListener("keydown", (e) => {
    if (!nodes.length) return;
    const i = Math.round(pos);
    const to = (k) => { e.preventDefault(); goToIndex(Math.max(0, Math.min(nodes.length - 1, k)), false); };
    if (e.key === "ArrowLeft" || e.key === "ArrowDown") to(i - 1);
    else if (e.key === "ArrowRight" || e.key === "ArrowUp") to(i + 1);
    else if (e.key === "PageDown") to(i - 10);
    else if (e.key === "PageUp") to(i + 10);
    else if (e.key === "Home") to(0);
    else if (e.key === "End") to(nodes.length - 1);
  });
  $("scrOldest").addEventListener("click", () => goToIndex(0, false));
  $("scrNewest").addEventListener("click", () => goToIndex(Math.max(0, nodes.length - 1), false));
  new ResizeObserver(() => layout()).observe(track);

  return {
    setNodes(list) { nodes = list; model = scrubberModel(list.map((n) => n.time)); layout(); },
    setPos(p) { pos = p; show(); },
  };
}
