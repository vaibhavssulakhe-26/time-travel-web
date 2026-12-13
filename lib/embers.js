// Pure positions for the floating ember particles (screen space) and the slow backdrop drift.
const TAU = Math.PI * 2;
const frac = (v) => v - Math.floor(v);

// p: a particle from lib/mobius makeParticles ({t,u,v,size,a}); tSec: seconds; i: its index.
export function emberAt(p, tSec, W, H, i = 0) {
  const fx = frac(p.t / TAU + tSec * p.v * 0.01);
  const fy = frac(p.u * 0.37 + 0.5 + p.t * 0.11 - tSec * p.v * 0.018); // drifts slowly upwards
  const twinkle = 0.55 + 0.45 * Math.sin(tSec * (0.8 + p.v * 4) + p.t * 3);
  return { x: fx * W, y: (0.04 + 0.92 * fy) * H, r: 0.7 + p.size * 0.9, a: clamp01(p.a * twinkle), warm: i % 3 !== 0 };
}
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

// How far the pre-rendered background layer is shifted at time tSec (very slow, tiny).
export const driftOffset = (tSec, ampX = 12, ampY = 7) => ({ x: Math.sin(tSec * 0.07) * ampX, y: Math.cos(tSec * 0.05) * ampY });
