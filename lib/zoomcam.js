// Cursor zoom for the flat Strip. The Strip draws everything through camera.project(); wrapping that camera applies one zoom
// (scale z about the screen origin plus a translation t) to every projected point, so the ribbon, dots, cards' leader lines and the
// hit areas all stay consistent. Pure: no DOM.
export const ZV_MIN = 1, ZV_MAX = 4;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const fin = (v, d = 0) => (Number.isFinite(v) ? v : d);

// Wraps a camera { focusScale, project(p) } so every projected point is x*z + tx, y*z + ty (and its scale * z).
export function zoomCamera(cam, z, tx, ty) {
  if (z === 1 && !tx && !ty) return cam;
  return { focusScale: cam.focusScale, project(p) { const q = cam.project(p); return { ...q, x: q.x * z + tx, y: q.y * z + ty, scale: q.scale * z }; } };
}
export const zoomPoint = (x, y, z, tx, ty) => ({ x: x * z + tx, y: y * z + ty });

// Zoom by `factor` about the screen point (px, py): the point under the cursor stays under the cursor.
// state { z, tx, ty } -> new state. The translation is kept so the picture always covers the canvas (w x h); at z = 1 it is 0.
export function zoomAbout(state, factor, px, py, w, h) {
  const z0 = clamp(fin(state.z, 1), ZV_MIN, ZV_MAX), z1 = clamp(z0 * (Number.isFinite(factor) && factor > 0 ? factor : 1), ZV_MIN, ZV_MAX);
  if (z1 <= ZV_MIN + 1e-9) return { z: 1, tx: 0, ty: 0 };
  const k = z1 / z0;
  return { z: z1, ...clampTranslation(px - (px - fin(state.tx)) * k, py - (py - fin(state.ty)) * k, z1, w, h) };
}
export function clampTranslation(tx, ty, z, w, h) {
  return { tx: clamp(tx, Math.min(0, w * (1 - z)), 0), ty: clamp(ty, Math.min(0, h * (1 - z)), 0) };
}
// The percentage shown: the geometric zoom divided by the page-window zoom (zoomed out = more pages along the ribbon).
export const percentOf = (z, windowZoom) => Math.round((100 * clamp(fin(z, 1), ZV_MIN, ZV_MAX)) / Math.max(1, fin(windowZoom, 1)));
