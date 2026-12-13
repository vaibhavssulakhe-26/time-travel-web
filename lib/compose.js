// Pure composition for the open layouts (Line, Arc, Flow): the drawn shape and the card row are
// one block, vertically centred in the ribbon area. The card row sits a fixed gap below the
// lowest point of the shape (over the cards' horizontal span), not at the bottom of the window.
import { makeCamera, clamp } from "./mobius.js";
import { fitShape, shapeCentre, shapeExtents, ribbonPoint, modeView } from "./layout.js";
import { planSlots, rowExtent, shiftPlan } from "./slots.js";

export const OPEN_MODES = ["line", "arc", "flow"];
export const isOpenMode = (m) => OPEN_MODES.includes(m);
export const PAD = 12;
export const ROW_GAP = 36;       // gap between the shape's lowest point and the card row: 36..48
export const ROW_GAP_MAX = 48;
export const LEADER_MAX = 60;    // the leader line from the focus card to its dot is never longer than this
export const WIDTH_FRAC = { line: 0.14, flow: 0.14, arc: 0.12 }; // trunk width as a fraction of the ribbon-area height

// End point of a leader that starts at `from` and points at `to`, but is at most `max` long.
export function leaderSegment(from, to, max = LEADER_MAX) {
  const dx = to.x - from.x, dy = to.y - from.y, d = Math.hypot(dx, dy);
  if (!d) return { x: from.x, y: from.y, len: 0, natural: 0 };
  const len = Math.min(d, max);
  return { x: from.x + (dx / d) * len, y: from.y + (dy / d) * len, len, natural: d };
}

// shape (optional, for Flow with branches): { centre, extents(w), points(w) } in world space.
export function defaultShape(mode) {
  return {
    centre: shapeCentre(mode),
    extents: null,
    points: (w) => { const out = []; for (let k = 0; k <= 72; k++) for (const sg of [-1, 1]) out.push(ribbonPoint(mode, k / 72, sg * w, 1)); return out; },
  };
}

export function composeOpen({ mode, W, H, dist = 4.2, shape = null, gap = ROW_GAP }) {
  const sh = shape || defaultShape(mode);
  const plan0 = planSlots(W, H);
  const row = rowExtent(plan0), rowH = row.bottom - row.top;
  const availTop = PAD, availBottom = Math.max(availTop + 1, H - plan0.hint - PAD), availH = availBottom - availTop;
  const g = clamp(gap, ROW_GAP, ROW_GAP_MAX);
  const regionH = Math.max(120, availH - rowH - g); // what is left for the shape once the card row and the gap are reserved
  const fit = fitShape(mode, W, H, regionH, dist, sh.extents, { widthFrac: WIDTH_FRAC[mode] || 0.14, widthRef: regionH, minW: 0.04, maxW: 0.42 });
  const cy0 = (availTop + availBottom) / 2;
  const cam = makeCamera({ focusPoint: sh.centre, yaw: 0, pitch: modeView(mode).pitch, dist, focal: fit.focal, width: W, height: 2 * cy0, pan: 1 });
  const pts = sh.points(fit.w).map((p) => cam.project(p));
  const rowL = Math.min(...plan0.slots.map((q) => q.bounds.x)), rowR = Math.max(...plan0.slots.map((q) => q.bounds.x + q.bounds.w));
  let topY = Infinity, botAll = -Infinity, lowest = -Infinity;
  for (const p of pts) {
    topY = Math.min(topY, p.y); botAll = Math.max(botAll, p.y);
    if (p.x >= rowL && p.x <= rowR) lowest = Math.max(lowest, p.y);
  }
  if (lowest === -Infinity) lowest = botAll; // nothing above the cards: use the whole shape
  const rowTopWanted = lowest + g;
  // centre the block (shape top .. card row bottom) in the available band
  const blockTop = topY, blockBottom = rowTopWanted + rowH;
  let shift = (availTop + availBottom) / 2 - (blockTop + blockBottom) / 2;
  if (blockBottom + shift > availBottom) shift = availBottom - blockBottom;   // never below the usable area
  if (blockTop + shift < availTop) shift = availTop - blockTop;               // never above it
  const rowTop = rowTopWanted + shift;
  const plan = shiftPlan(plan0, rowTop - row.top);
  return {
    fit, plan, gap: g, regionH, availTop, availBottom, cy: cy0 + shift,
    shapeTop: topY + shift, shapeBottom: botAll + shift, lowest: lowest + shift,
    rowTop, rowBottom: rowTop + rowH, rowL, rowR,
  };
}
