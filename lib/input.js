// Pure input rules for the Strip (wheel, trackpad swipes, drag). No DOM.
import { clamp, clampTravel } from "./mobius.js";

// Signed travel amount in pixels from a wheel event: the dominant axis wins, so vertical
// scrolling, two-finger horizontal swipes and shift+wheel all work. Positive = towards newer.
export function wheelAmount(e) {
  const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
  const dx = (Number(e.deltaX) || 0) * unit, dy = (Number(e.deltaY) || 0) * unit;
  return Math.abs(dx) > Math.abs(dy) ? dx : dy;
}
export const WHEEL_NODES_PER_PX = 0.015;
// Nodes to move for a wheel amount. Reduced motion: exactly one node per accepted event.
export function wheelSteps(amount, reduced = false) {
  if (!amount) return 0;
  return reduced ? Math.sign(amount) : amount * WHEEL_NODES_PER_PX;
}

export const YAW_LIMIT = 1.1;
export const PITCH_MIN = -1.1, PITCH_MAX = -0.15;
export const DRAG_PX_PER_NODE = 26;

// New view state after dragging by (dx, dy) pixels from `start` {yaw, pitch, pos}.
// pos is a node position (0..count-1). Line mode: horizontal drag travels (drag right =
// go back in time, like pulling a strip). Arc and loop: drag orbits.
export function applyDrag(mode, start, dx, dy, count) {
  if (mode === "line") {
    const max = Math.max(0, count - 1);
    return { yaw: start.yaw, pitch: start.pitch, pos: clamp(start.pos - dx / DRAG_PX_PER_NODE, 0, max) };
  }
  return {
    yaw: clamp(start.yaw + dx * 0.005, -YAW_LIMIT, YAW_LIMIT),
    pitch: clamp(start.pitch + dy * 0.004, PITCH_MIN, PITCH_MAX),
    pos: start.pos,
  };
}
export const posToTravel = (pos, count) => (count <= 1 ? 0.5 : clampTravel(pos / (count - 1)));

// Drag in the hologram strip: a horizontal drag always slides the ribbon (like pulling it);
// in Arc and Loop it also adds a small tilt and yaw that the renderer eases back.
export const TILT_YAW_MAX = 0.35, TILT_PITCH_MAX = 0.25;
export function dragView(mode, startPos, dx, dy, count) {
  const max = Math.max(0, count - 1);
  return {
    pos: clamp(startPos - dx / DRAG_PX_PER_NODE, 0, max),
    yawOff: mode === "line" ? 0 : clamp(dx * 0.0015, -TILT_YAW_MAX, TILT_YAW_MAX),
    pitchOff: mode === "line" ? 0 : clamp(dy * 0.002, -TILT_PITCH_MAX, TILT_PITCH_MAX),
  };
}
// Velocity (nodes/s) at release from recent [timeMs, pos] samples (last ~100 ms).
export function releaseVelocity(samples, nowMs, windowMs = 100) {
  const recent = samples.filter((s) => nowMs - s[0] <= windowMs);
  if (recent.length < 2) return 0;
  const a = recent[0], b = recent[recent.length - 1];
  const dt = (b[0] - a[0]) / 1000;
  return dt > 0 ? (b[1] - a[1]) / dt : 0;
}
