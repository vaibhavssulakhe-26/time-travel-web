// Pure layout modes for the Strip: where the ribbon runs and where each node sits.
// No drawing here. u is the position along the ribbon, 0 (oldest end) .. 1 (newest end).
import { TAU, T_MARGIN, clamp, centerline, ribbonDir, clampTravel, travelOfIndex, makeCamera } from "./mobius.js";

export const LAYOUTS = ["line", "arc", "loop", "flow"];
export const DEFAULT_LAYOUT = "flow"; // new users start in Flow; a saved choice is kept
// Flow is the Line ribbon (the trunk) plus branch arcs from lib/flow.js; with no branches it is exactly Line.
// The layouts offered in the header. "line" is merged into Flow (Flow with no branches is exactly Line);
// "line" stays an internal mode of the maths only.
export const LAYOUT_OPTIONS = [
  { id: "flow", label: "Flow", tip: "Flow: a time line that branches into arcs" },
  { id: "arc", label: "Arc", tip: "Arc: the time line bent into a bowl" },
  { id: "loop", label: "Loop", tip: "Loop: the time line as a figure-eight" },
];
// A saved "line" becomes "flow"; anything unknown becomes the default.
export const migrateLayout = (m) => (m === "line" ? "flow" : LAYOUT_OPTIONS.some((o) => o.id === m) ? m : DEFAULT_LAYOUT);
export const normalizeLayout = migrateLayout;

export const MARGIN_U = T_MARGIN / TAU; // keeps the first/last node off the very end of the ribbon
export const uOfTravel = (v) => MARGIN_U + clampTravel(v) * (1 - 2 * MARGIN_U);
export const nodeU = (i, count) => uOfTravel(travelOfIndex(i, count));

export const LINE_LEN = 3.6;
export const ARC_R = 1.7;

const norm2 = (x, y) => { const l = Math.hypot(x, y) || 1; return [x / l, y / l]; };

// Centre point c and across-ribbon direction d (unit) at u. Every mode makes one half twist.
export function ribbonSample(mode, u, R = 1) {
  const uu = Number.isFinite(u) ? u : 0;
  if (mode === "line" || mode === "flow") {
    const phi = Math.PI * uu;
    return { c: { x: (uu - 0.5) * LINE_LEN * R, y: 0, z: 0.22 * R * Math.sin(uu * TAU * 1.25) }, d: { x: 0, y: Math.cos(phi), z: Math.sin(phi) } };
  }
  if (mode === "arc") {
    const th = Math.PI * (1 - uu); // a bowl (like a smile): left (oldest) down to the lowest point in the middle, up to the right (newest)
    const tx = Math.PI * ARC_R * Math.sin(th), ty = Math.PI * 0.8 * ARC_R * Math.cos(th);
    const [ux, uy] = norm2(tx, ty);
    const phi = Math.PI * uu, cph = Math.cos(phi);
    return { c: { x: ARC_R * R * Math.cos(th), y: (0.55 - 0.8 * ARC_R * Math.sin(th)) * R, z: 0 }, d: { x: cph * -uy, y: cph * ux, z: Math.sin(phi) } };
  }
  const t = uu * TAU;
  return { c: centerline(t, R), d: ribbonDir(t) };
}
export function ribbonPoint(mode, u, s = 0, R = 1) {
  const { c, d } = ribbonSample(mode, u, R);
  return { x: c.x + s * d.x, y: c.y + s * d.y, z: c.z + s * d.z };
}

// View settings per mode (the camera tilt, how far the view follows the focus, how big the shape is).
export function modeView(mode) {
  if (mode === "line" || mode === "flow") return { pitch: -0.3, pan: 0.12, halfW: 1.95, halfH: 0.75 };
  if (mode === "arc") return { pitch: -0.6, pan: 0.15, halfW: 1.95, halfH: 1.0 };
  return { pitch: -0.8, pan: 0.3, halfW: 1.7, halfH: 1.0 };
}

// World position of every node for a mode (oldest first). Used by the renderer and by tests.
export function layoutPositions(mode, count, R = 1) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const u = nodeU(i, count);
    const { c } = ribbonSample(mode, u, R);
    out.push({ i, u, x: c.x, y: c.y, z: c.z });
  }
  return out;
}

// ---------- phase: the ribbon follows the focus ----------
// The strip has one continuous phase (a float node position). The camera always keeps the
// focus point at a fixed anchor on screen and turns the ribbon a little so its direction
// at the focus stays similar, so the ribbon appears to slide and rotate past the anchor.
export const focusU = (pos, count) => uOfTravel(count <= 1 ? 0.5 : clampTravel(pos / (count - 1)));

// Which part of the ribbon is drawn, as [u0, u0 + len]: a closed loop shows one full lap
// centred on the focus; open modes show a window a little wider than the screen needs.
export function phaseWindow(mode, uf) {
  const len = mode === "loop" ? 1 : 1.1;
  return { u0: uf - len / 2, len };
}

// Screen anchor of the focus point as fractions of the ribbon area (width, height).
export function anchorFor(mode) {
  if (mode === "loop") return { x: 0.5, y: 0.6 };   // front, lower centre
  if (mode === "arc") return { x: 0.5, y: 0.55 };
  return { x: 0.5, y: 0.5 };
}

// Direction of the ribbon at u in the page plane, relative to a mode's reference direction,
// in radians, always in (-pi, pi] so it never jumps. Line: always 0.
export function tangentAngle(mode, u) {
  if (mode === "line" || mode === "flow") return 0;
  const e = 0.002;
  const a = ribbonSample(mode, u - e).c, b = ribbonSample(mode, u + e).c;
  const ang = Math.atan2(b.y - a.y, b.x - a.x) - (mode === "loop" ? Math.PI / 2 : 0);
  return Math.atan2(Math.sin(ang), Math.cos(ang));
}
const ALIGN = { line: 0, flow: 0, arc: 0, loop: 0.06 }; // open layouts never rotate, so the composition below stays put
// Extra yaw (radians) added to the camera so the ribbon turns as the phase moves.
export const phaseYaw = (mode, u) => -ALIGN[mode] * tangentAngle(mode, u);

// ---------- fit: the whole shape inside the canvas, scale from its projected bounds ----------
export const FIT_MARGIN = 0.08;       // fraction of the canvas kept free on every side at rest
export const MAX_PAN = 0.15;          // the view may follow the focus by at most this fraction of the canvas
export const RIBBON_HALF_DEFAULT = 0.3;
export const RIBBON_TARGET = 0.09;    // ribbon width as a fraction of the canvas height

// World-space bounding-box centre of the centre line: the point kept at the middle of the view.
const centreCache = new Map();
export function shapeCentre(mode) {
  if (centreCache.has(mode)) return centreCache.get(mode);
  const lo = { x: Infinity, y: Infinity, z: Infinity }, hi = { x: -Infinity, y: -Infinity, z: -Infinity };
  for (let k = 0; k <= 96; k++) {
    const c = ribbonSample(mode, k / 96).c;
    for (const a of ["x", "y", "z"]) { lo[a] = Math.min(lo[a], c[a]); hi[a] = Math.max(hi[a], c[a]); }
  }
  const out = { x: (lo.x + hi.x) / 2, y: (lo.y + hi.y) / 2, z: (lo.z + hi.z) / 2 };
  centreCache.set(mode, out);
  return out;
}

// Largest projected half-extent of the ribbon (focal 1, centred on the shape), over many focus
// positions: the turn that follows the focus changes the bounds, so the worst case is used and
// the scale never changes while you travel (no zooming).
const extCache = new Map();
export function shapeExtents(mode, w, dist = 4.2) {
  const key = `${mode}|${w.toFixed(3)}|${dist}`;
  if (extCache.has(key)) return extCache.get(key);
  const centre = shapeCentre(mode), pitch = modeView(mode).pitch;
  let ex = 1e-6, ey = 1e-6;
  for (let f = 0; f <= 12; f++) {
    const uf = MARGIN_U + ((1 - 2 * MARGIN_U) * f) / 12;
    const cam = makeCamera({ focusPoint: centre, yaw: phaseYaw(mode, uf), pitch, dist, focal: 1, width: 0, height: 0, pan: 1 });
    for (let k = 0; k <= 72; k++) for (const sgn of [-1, 1]) {
      const q = cam.project(ribbonPoint(mode, k / 72, sgn * w, 1));
      ex = Math.max(ex, Math.abs(q.x)); ey = Math.max(ey, Math.abs(q.y));
    }
  }
  if (extCache.size > 40) extCache.clear();
  const out = { ex, ey };
  extCache.set(key, out);
  return out;
}

// focal (pixels * dist) and ribbon half-width for a canvas W x H whose ribbon area (above the
// cards) is W x RH. The shape fills the area minus FIT_MARGIN on every side; the ribbon is made
// about RIBBON_TARGET of the canvas height wide.
export function fitShape(mode, W, H, RH, dist = 4.2, extents = null, opts = {}) {
  const w = Math.max(1, W), rh = Math.max(1, RH), h = Math.max(1, H);
  const focalFor = (hw) => { const { ex, ey } = extents ? extents(hw) : shapeExtents(mode, hw, dist); return Math.min(((0.5 - FIT_MARGIN) * w) / ex, ((0.5 - FIT_MARGIN) * rh) / ey); };
  const k1 = focalFor(RIBBON_HALF_DEFAULT) / dist;                         // pixels per world unit, first guess
  const target = (opts.widthFrac ?? RIBBON_TARGET) * (opts.widthRef ?? h); // wanted ribbon width in pixels
  const lo = opts.minW ?? 0.1, hi = opts.maxW ?? 0.34;
  let hw = clamp(Math.round((target / (2 * k1)) / 0.005) * 0.005, lo, hi);
  if (opts.widthFrac !== undefined) { // open layouts: refine twice so the drawn width lands on the target
    for (let it = 0; it < 2; it++) hw = clamp(Math.round((target / (2 * (focalFor(hw) / dist))) / 0.005) * 0.005, lo, hi);
  }
  return { focal: focalFor(hw), w: hw };
}
export const fitFocal = (mode, W, RH, dist = 4.2) => fitShape(mode, W, RH / 0.65, RH, dist).focal;

// The camera for a focus position: the shape stays centred; the view follows the focus only by
// panning, by at most MAX_PAN of the canvas, and never zooms. Returns the camera, the focus
// point's screen position and the pan that was applied.
export function cameraFor({ mode, uf, W, RH, focal, yawOff = 0, pitchOff = 0, dist = 4.2, R = 1, centre: centreIn = null, focusWorld = null, cy: cyIn = null, lockY = false }) {
  const yaw = yawOff + phaseYaw(mode, uf), pitch = modeView(mode).pitch + pitchOff, centre = centreIn || shapeCentre(mode);
  const mk = (cx, cy) => makeCamera({ focusPoint: centre, yaw, pitch, R, dist, focal, width: 2 * cx, height: 2 * cy, pan: 1 });
  const cy0 = cyIn ?? RH / 2; // screen y of the shape's centre (the composition decides it for the open layouts)
  const rest = mk(W / 2, cy0);
  const fw = focusWorld || ribbonPoint(mode, uf, 0, R);
  const f0 = rest.project(fw);
  const a = anchorFor(mode);
  const dx = clamp(a.x * W - f0.x, -MAX_PAN * W, MAX_PAN * W), dy = lockY ? 0 : clamp(a.y * RH - f0.y, -MAX_PAN * RH, MAX_PAN * RH);
  const cam = mk(W / 2 + dx, cy0 + dy);
  const fp = cam.project(fw);
  return { cam, rest, focus: { x: fp.x, y: fp.y }, pan: { dx, dy } };
}

// Which part of the ribbon is drawn: a closed loop shows its full lap (centred on the focus so
// the seam stays at the back); open layouts show the whole ribbon, 0..1.
export const renderWindow = (mode, uf) => (mode === "loop" ? phaseWindow(mode, uf) : { u0: 0, len: 1 });
