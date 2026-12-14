// Pure zoom maths for the Tree view. A view is { scale, tx, ty }: screen = world * scale + (tx, ty).
export const MIN_ZOOM = 0.1;   // lowest scale reachable with - / wheel
export const MAX_ZOOM = 2.5;
export const FIT_MIN = 0.05;   // Fit may go lower so that every node is inside the view
export const STEP = 1.25;

const num = (v, d) => (Number.isFinite(v) ? v : d);

// Keeps a scale inside [lo, hi]; anything that is not a finite number becomes 1.
export function clampZoom(s, lo = MIN_ZOOM, hi = MAX_ZOOM) {
  return Math.min(hi, Math.max(lo, num(s, 1)));
}

// Factor for the + (dir > 0) and - (dir < 0) buttons.
export const stepFactor = (dir) => (dir > 0 ? STEP : 1 / STEP);

// Factor for a wheel event. Pinch gestures and Ctrl+wheel arrive as wheel events with ctrlKey and small deltas,
// so they get a stronger gain. deltaMode 1 = lines, 2 = pages.
export function wheelFactor(deltaY, deltaMode = 0, ctrlKey = false) {
  const px = num(deltaY, 0) * (deltaMode === 1 ? 16 : deltaMode === 2 ? 400 : 1);
  const clamped = Math.max(-400, Math.min(400, px));
  return Math.exp(-clamped * (ctrlKey ? 0.01 : 0.0015));
}

// Zoom by `factor` keeping the screen point (cx, cy) fixed. Zooming OUT is never blocked by the lower limit
// when the view is already below it (after Fit), and zooming IN is never blocked by it either.
export function zoomAbout(view, factor, cx, cy, lo = MIN_ZOOM, hi = MAX_ZOOM) {
  const s = num(view.scale, 1);
  const floor = Math.min(lo, s);
  const ns = clampZoom(s * num(factor, 1), floor, hi);
  const k = ns / s;
  return { scale: ns, tx: cx - (cx - num(view.tx, 0)) * k, ty: cy - (cy - num(view.ty, 0)) * k };
}

// Scale and offset that put a w x h world fully inside a vw x vh view, centred. Never enlarges past maxScale.
export function fitToBounds(w, h, vw, vh, { pad = 30, min = FIT_MIN, maxScale = 1 } = {}) {
  if (!(w > 0) || !(h > 0) || !(vw > 0) || !(vh > 0)) return { scale: 1, tx: pad, ty: pad };
  const scale = clampZoom(Math.min((vw - 2 * pad) / w, (vh - 2 * pad) / h, maxScale), min, MAX_ZOOM);
  return { scale, tx: (vw - w * scale) / 2, ty: (vh - h * scale) / 2 };
}

// ---- Strip / Flow zoom: the strip and the flow are one ribbon, and zooming OUT shows more of it.
// The zoom level is how many times the base window (60 pages) is shown: 1 = the usual strip, up to STRIP_ZOOM_MAX
// times as many pages (at most STRIP_COUNT_MAX drawn). Drawing is capped; no data is removed.
export const STRIP_BASE = 60;
export const STRIP_ZOOM_MIN = 1;
export const STRIP_COUNT_MAX = 300;
export const STRIP_ZOOM_MAX = STRIP_COUNT_MAX / STRIP_BASE;
export const clampStripZoom = (z) => clampZoom(z, STRIP_ZOOM_MIN, STRIP_ZOOM_MAX);
// factor > 1 zooms in (fewer pages, bigger), factor < 1 zooms out (more pages)
export const stripZoomBy = (z, factor) => clampStripZoom(num(z, 1) / (Number.isFinite(factor) && factor > 0 ? factor : 1));
export const stripCount = (z, total = Infinity) => Math.max(0, Math.min(Math.round(STRIP_BASE * clampStripZoom(z)), STRIP_COUNT_MAX, total));
// "pages shown" text for the strip note
export const stripZoomText = (z, shown, total) => (clampStripZoom(z) > 1 ? `Zoomed out: ${shown} of ${total} pages in view.` : "");

// Scale and offset that centre a world rectangle in a vw x vh view (used when a bubble is clicked to zoom into a cluster).
export function fitRect(rect, vw, vh, { pad = 40, minScale = MIN_ZOOM, maxScale = MAX_ZOOM } = {}) {
  if (!rect || !(rect.w > 0) || !(rect.h > 0) || !(vw > 0) || !(vh > 0)) return { scale: 1, tx: pad, ty: pad };
  const scale = clampZoom(Math.min((vw - 2 * pad) / rect.w, (vh - 2 * pad) / rect.h), minScale, maxScale);
  return { scale, tx: vw / 2 - (rect.x + rect.w / 2) * scale, ty: vh / 2 - (rect.y + rect.h / 2) * scale };
}
