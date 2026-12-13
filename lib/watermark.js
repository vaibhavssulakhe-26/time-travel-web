// Pure placement of the faint month name painted on the ribbon near the focus.
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const WM_MAX_ANGLE = 0.2094;   // 12 degrees
export const WM_MAX_FONT_OF_H = 0.07; // at most 7% of the canvas height

// textWidth100: measured width of the text at a 100 px font (keeps this DOM-free).
// anchor: focus point on screen; tangent: ribbon direction there; facing: 0..1 of the ribbon at
// the focus (low = seen from behind or edge-on). Returns null when it does not fit completely.
export function watermarkPlan({ W, H, anchor, tangent, textWidth100, facing = 1, minFont = 22 }) {
  if (!(textWidth100 > 0) || W < 520 || H < 260 || !anchor || facing < 0.35) return null;
  let ang = Math.atan2(tangent ? tangent.y : 0, tangent ? tangent.x : 1);
  if (!Number.isFinite(ang)) ang = 0;
  if (ang > Math.PI / 2) ang -= Math.PI; else if (ang < -Math.PI / 2) ang += Math.PI; // never upside down
  ang = clamp(ang, -WM_MAX_ANGLE, WM_MAX_ANGLE);
  const c = Math.abs(Math.cos(ang)), sn = Math.abs(Math.sin(ang));
  const font = Math.min(WM_MAX_FONT_OF_H * H, 0.12 * W);
  if (font < minFont) return null;
  const tw = (textWidth100 * font) / 100;
  const hw = (tw * c + font * sn) / 2, hh = (tw * sn + font * c) / 2;
  const m = 8;
  // above-right of the focus first, then the other sides; the first spot that fits entirely wins
  for (const [dx, dy] of [[0.06, -0.12], [-0.06, -0.12], [0.06, 0.1], [-0.06, 0.1]]) {
    const cx = anchor.x + dx * W, cy = anchor.y + dy * H - (dy < 0 ? 0.2 * font : -0.2 * font);
    if (cx - hw >= m && cx + hw <= W - m && cy - hh >= m && cy + hh <= H - m) {
      return { cx, cy, angle: ang, skew: -0.06 * Math.sign(ang || 1), font, alpha: 0.08, bounds: { x: cx - hw, y: cy - hh, w: 2 * hw, h: 2 * hh } };
    }
  }
  return null;
}
