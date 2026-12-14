// Real 3D Moebius strip geometry, camera maths, node placement and picking for the WebGL view. Pure: no DOM, no GL.
// The strip is a solid: a rectangle (width 2W, thickness 2T) swept once around a circle of radius R while it turns by half a
// turn (a half twist). Because the turn is 180 degrees, the sweep closes on itself with the rectangle's sides swapped
// (top <-> bottom, left <-> right): one continuous surface, no seam. Vectors are plain arrays [x, y, z].
const TAU = Math.PI * 2;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const fin = (v, d = 0) => (Number.isFinite(v) ? v : d);

export const R = 1, W = 0.21, T = 0.007; // ring radius, half width, half thickness (world units): a thin glass ribbon, not a slab

// ---- vectors and matrices (column-major 4x4 like WebGL)
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const scale = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a) => Math.hypot(a[0], a[1], a[2]);
export const norm = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export const lerp3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

export function perspective(fovy, aspect, near, far) {
  const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
  return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0];
}
export function lookAt(eye, target, up = [0, 0, 1]) {
  const z = norm(sub(eye, target)), x = norm(cross(up, z)), y = cross(z, x);
  return [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, eye), -dot(y, eye), -dot(z, eye), 1];
}
export function mul(a, b) { // a * b
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; }
  return o;
}
// World point -> { x, y (CSS px, y down), depth (0 near .. 1 far), w, front } for a view-projection matrix and a w x h viewport.
export function project(vp, p, w, h) {
  const x = vp[0] * p[0] + vp[4] * p[1] + vp[8] * p[2] + vp[12], y = vp[1] * p[0] + vp[5] * p[1] + vp[9] * p[2] + vp[13];
  const z = vp[2] * p[0] + vp[6] * p[1] + vp[10] * p[2] + vp[14], ww = vp[3] * p[0] + vp[7] * p[1] + vp[11] * p[2] + vp[15];
  if (!(ww > 1e-6)) return { x: NaN, y: NaN, depth: 1, w: ww, front: false };
  return { x: (x / ww * 0.5 + 0.5) * w, y: (1 - (y / ww * 0.5 + 0.5)) * h, depth: z / ww * 0.5 + 0.5, w: ww, front: true };
}

// ---- the surface
// Frame at ring angle u: centre C, radial e, width axis a (turns with u/2), thickness axis b.
export function frameAt(u) {
  const c = Math.cos(u), s = Math.sin(u), th = u / 2, ct = Math.cos(th), st = Math.sin(th);
  const e = [c, s, 0];
  return { C: [R * c, R * s, 0], e, a: [ct * c, ct * s, st], b: [-st * c, -st * s, ct] };
}
// Point at ring angle u, across-width offset p (-W..W) and thickness offset q (-T..T).
export function surfaceAt(u, p = 0, q = 0) {
  const f = frameAt(u);
  return [f.C[0] + p * f.a[0] + q * f.b[0], f.C[1] + p * f.a[1] + q * f.b[1], f.C[2] + p * f.a[2] + q * f.b[2]];
}
// Unit normal of the strip's top face at u (the thickness axis).
export const normalAt = (u) => frameAt(u).b;

// ---- the mesh. N rings around, K steps along each of the 4 sides. Every side has its own vertices so edges stay sharp.
export function buildMesh({ N = 240, K = 6 } = {}) {
  const side = K + 1, per = 4 * side;                 // vertices per ring
  const pos = new Float32Array(N * per * 3), nor = new Float32Array(N * per * 3), uv = new Float32Array(N * per * 3);
  const corner = (s, k) => { // (p, q) on side s at step k; sides run top (-W..W), right (T..-T), bottom (W..-W), left (-T..T)
    const f = k / K;
    if (s === 0) return { p: -W + 2 * W * f, q: T, hint: "b+", edge: Math.pow(Math.abs(-W + 2 * W * f) / W, 8) };
    if (s === 1) return { p: W, q: T - 2 * T * f, hint: "a+", edge: 1 };
    if (s === 2) return { p: W - 2 * W * f, q: -T, hint: "b-", edge: Math.pow(Math.abs(W - 2 * W * f) / W, 8) };
    return { p: -W, q: -T + 2 * T * f, hint: "a-", edge: 1 };
  };
  const eps = 1e-4;
  for (let i = 0; i < N; i++) {
    const u = (TAU * i) / N, f = frameAt(u);
    for (let s = 0; s < 4; s++) for (let k = 0; k <= K; k++) {
      const c = corner(s, k), vi = i * per + s * side + k;
      const P = surfaceAt(u, c.p, c.q);
      // normal = across the sweep: d/du x d/d(side direction), oriented outwards by the side's hint
      const du = sub(surfaceAt(u + eps, c.p, c.q), surfaceAt(u - eps, c.p, c.q));
      const along = s % 2 === 0 ? f.a : f.b;
      let n = norm(cross(du, along));
      const out = c.hint === "b+" ? f.b : c.hint === "b-" ? scale(f.b, -1) : c.hint === "a+" ? f.a : scale(f.a, -1);
      if (dot(n, out) < 0) n = scale(n, -1);
      pos.set(P, vi * 3); nor.set(n, vi * 3); uv[vi * 3] = u; uv[vi * 3 + 1] = c.edge; uv[vi * 3 + 2] = c.p / W;
    }
  }
  const idx = [];
  const half = per / 2;                                // the seam swaps top<->bottom and left<->right: a shift by two sides
  const vertex = (i, j) => (i === N ? j = (j + half) % per : j, (i % N) * per + j);
  for (let i = 0; i < N; i++) for (let s = 0; s < 4; s++) for (let k = 0; k < K; k++) {
    const j = s * side + k;
    const a = vertex(i, j), b = vertex(i, j + 1), c2 = vertex(i + 1, j + 1), d = vertex(i + 1, j);
    idx.push(a, b, c2, a, c2, d);
  }
  // make every triangle face the way its vertex normals point
  for (let t = 0; t < idx.length; t += 3) {
    const [i0, i1, i2] = [idx[t], idx[t + 1], idx[t + 2]];
    const p0 = [pos[i0 * 3], pos[i0 * 3 + 1], pos[i0 * 3 + 2]], p1 = [pos[i1 * 3], pos[i1 * 3 + 1], pos[i1 * 3 + 2]], p2 = [pos[i2 * 3], pos[i2 * 3 + 1], pos[i2 * 3 + 2]];
    const g = cross(sub(p1, p0), sub(p2, p0));
    const n = [nor[i0 * 3] + nor[i1 * 3] + nor[i2 * 3], nor[i0 * 3 + 1] + nor[i1 * 3 + 1] + nor[i2 * 3 + 1], nor[i0 * 3 + 2] + nor[i1 * 3 + 2] + nor[i2 * 3 + 2]];
    if (dot(g, n) < 0) { idx[t + 1] = i2; idx[t + 2] = i1; }
  }
  return { positions: pos, normals: nor, uvs: uv, indices: new Uint16Array(idx), vertexCount: N * per, triangleCount: idx.length / 3, rings: N, steps: K };
}

// ---- memory nodes on the strip. progress 0..1 (oldest..newest) -> ring angle, leaving a small gap at the seam.
export const U_START = 0.35, U_END = TAU - 0.35;
export const uOfProgress = (p) => U_START + clamp(fin(p, 0), 0, 1) * (U_END - U_START);
export function nodePoint(index, count, lift = 0.07) {
  const p = count <= 1 ? 0.5 : index / (count - 1);
  const u = uOfProgress(p);
  const across = W * 0.5 * (index % 2 ? 1 : -1) * (0.55 + 0.45 * Math.sin(index * 1.3 + 0.7)); // alternate sides of the centre line
  const f = frameAt(u);
  // the strip is one surface with two faces; a node sits on the face that points outwards and upwards (towards the camera)
  const s = dot(f.b, add(f.e, [0, 0, 0.6])) >= 0 ? 1 : -1;
  const normal = scale(f.b, s);
  const P = add(surfaceAt(u, across, s * T), scale(normal, lift)); // a little above that face
  return { u, p, pos: P, normal };
}
export function placeNodes(nodes) {
  const n = nodes.length;
  return nodes.map((nd, i) => ({ id: nd.id, i, ...nodePoint(i, n) }));
}

// ---- links between connected pages: a curved arc lifted above the surface (the caller draws it as lines or a moving light)
export function linkArc(a, b, segments = 14) {
  const mid = scale(add(a.pos, b.pos), 0.5), lift = 0.05 + 0.1 * Math.min(1, len(sub(a.pos, b.pos)) / 1.2);
  const nrm = norm(add(a.normal, b.normal));
  const c = add(mid, scale(nrm, lift * 1.4));
  const pts = [];
  for (let k = 0; k <= segments; k++) pts.push(bezier3(a.pos, c, b.pos, k / segments));
  return { control: c, points: pts };
}
export function bezier3(a, c, b, t) {
  const u = clamp(fin(t), 0, 1), v = 1 - u;
  return [v * v * a[0] + 2 * v * u * c[0] + u * u * b[0], v * v * a[1] + 2 * v * u * c[1] + u * u * b[1], v * v * a[2] + 2 * v * u * c[2] + u * u * b[2]];
}
export function buildLinks(nodes, placed) {
  const at = new Map(placed.map((p) => [p.id, p]));
  const out = [];
  for (const nd of nodes) {
    const a = nd.parentId ? at.get(nd.parentId) : null, b = at.get(nd.id);
    if (a && b && a !== b) out.push({ from: a.id, to: b.id, ...linkArc(a, b) });
  }
  return out;
}

// ---- camera. Orbit around a target; yaw/pitch in radians, dist in world units. Z is up.
export const DIST_MIN = 1.0, DIST_MAX = 8, DIST_DEFAULT = 2.2, FOV = 0.82; // the default is a close-up: the strip fills most of the view
export const clampDist = (d) => clamp(fin(d, DIST_DEFAULT), DIST_MIN, DIST_MAX);
// Zoom factor > 1 moves the camera closer (zoom in).
export const zoomDist = (dist, factor) => clampDist(dist / (Number.isFinite(factor) && factor > 0 ? factor : 1));
// How much the camera target follows the focused part of the strip: fully when close, not at all when far (the whole strip shows).
export const followAmount = (dist) => clamp((6.5 - clampDist(dist)) / 5, 0, 1) * 0.85;
export function cameraPose({ focusU = Math.PI, dist = DIST_DEFAULT, userYaw = 0, userPitch = 0, orbit = 0, lean = { x: 0, y: 0 }, pan = [0, 0, 0] }) {
  const d = clampDist(dist), fol = followAmount(d);
  const focus = surfaceAt(focusU, 0, 0);
  const target = add(lerp3([0, 0, 0], focus, fol), [fin(pan[0]), fin(pan[1]), fin(pan[2])]); // pan: where zooming towards the cursor moved the view
  const yaw = focusU * fol + userYaw + orbit + fin(lean.x) * 0.05;       // look at the focused part from outside the ring
  const pitch = clamp(0.55 + userPitch + fin(lean.y) * 0.035, -1.35, 1.35);
  const eye = [target[0] + d * Math.cos(pitch) * Math.cos(yaw), target[1] + d * Math.cos(pitch) * Math.sin(yaw), target[2] + d * Math.sin(pitch)];
  return { eye, target, yaw, pitch, dist: d };
}
// shiftY moves the whole picture up (clip space, 0.3 = 15% of the height) to leave room for the page cards below the ribbon.
export function viewProjection(pose, w, h, shiftY = 0) {
  const vp = mul(perspective(FOV, Math.max(0.1, w / Math.max(1, h)), 0.05, 40), lookAt(pose.eye, pose.target));
  if (!shiftY) return vp;
  const lens = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  lens[13] = fin(shiftY); // y_clip += shiftY * w_clip
  return mul(lens, vp);
}

// ---- picking: the visible node nearest to a screen point (CSS px), within `radius` px. A node on the far side of the strip is not pickable.
export function pickNode(placed, vp, eye, x, y, w, h, radius = 16) {
  let best = null, bd = radius * radius;
  for (const n of placed) {
    const s = project(vp, n.pos, w, h);
    if (!s.front || s.x < -50 || s.x > w + 50 || s.y < -50 || s.y > h + 50) continue;
    if (dot(n.normal, sub(eye, n.pos)) <= 0) continue; // on the far side of the ribbon: hidden by it
    const d = (s.x - x) ** 2 + (s.y - y) ** 2;
    if (d < bd) { bd = d; best = { id: n.id, i: n.i, x: s.x, y: s.y }; }
  }
  return best;
}

// ---- background particles: deterministic positions in a shell around the strip.
export function particles(count = 420, seed = 7) {
  let s = seed >>> 0 || 1;
  const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  const out = new Float32Array(count * 5); // x y z size phase
  for (let i = 0; i < count; i++) {
    const r = 2.6 + rnd() * 6.5, th = rnd() * TAU, z = rnd() * 2 - 1, rr = Math.sqrt(1 - z * z);
    out.set([r * rr * Math.cos(th), r * rr * Math.sin(th), r * z, 0.6 + rnd() * 1.8, rnd() * TAU], i * 5);
  }
  return out;
}

// ---- zoom towards the cursor
// Zoom percent shown to the user: 100% = the default close-up; more = closer, less = further away.
export const zoomPercent = (dist) => Math.round((100 * DIST_DEFAULT) / clampDist(dist));
// The camera's right / up / forward unit vectors.
export function cameraBasis(pose) {
  const forward = norm(sub(pose.target, pose.eye)), right = norm(cross(forward, [0, 0, 1])), up = cross(right, forward);
  return { forward, right, up };
}
// The world point under a screen point (ndcX, ndcY in -1..1, y up) on the plane through the camera target facing the camera.
export function pointUnderCursor(pose, ndcX, ndcY, aspect, shiftY = 0) {
  const { right, up } = cameraBasis(pose), th = Math.tan(FOV / 2), d = pose.dist;
  return add(pose.target, add(scale(right, clamp(fin(ndcX), -1, 1) * th * Math.max(0.1, fin(aspect, 1)) * d), scale(up, (clamp(fin(ndcY), -1, 1) - fin(shiftY)) * th * d)));
}
// Zoom towards the cursor: finds the pan (an offset added to the camera target, see cameraPose) for which the world point P still appears
// at the screen point `at` {x, y} (CSS px) once the camera is at distance `dist`. mkPose(dist, pan) builds the camera exactly as the
// renderer does (follow, yaw, tilt), so whatever else moves with the distance is taken into account. A few corrections converge.
export function anchorPan({ mkPose, P, at, w, h, shiftY = 0, dist, pan = [0, 0, 0], iters = 6 }) {
  let p = [fin(pan[0]), fin(pan[1]), fin(pan[2])];
  for (let i = 0; i < iters; i++) {
    const pose = mkPose(dist, p), s = project(viewProjection(pose, w, h, shiftY), P, w, h);
    if (!s.front) break;
    const dx = at.x - s.x, dy = at.y - s.y;
    if (Math.hypot(dx, dy) < 0.2) break;
    const { right, up } = cameraBasis(pose), f = (h / 2) / Math.tan(FOV / 2) / Math.max(0.05, s.w); // pixels per world unit at P's depth
    p = [0, 1, 2].map((k) => p[k] - (right[k] * dx) / f + (up[k] * dy) / f);
  }
  return p;
}
// Zoomed far out the strip is centred again (the pan fades to nothing); the pan is also kept small enough to stay near the ring.
export function fadePan(pan, dist, max = 2) {
  const k = clamp((6.5 - clampDist(dist)) / 3.3, 0, 1);
  const v = [fin(pan[0]) * k, fin(pan[1]) * k, fin(pan[2]) * k], l = len(v);
  return l > max ? scale(v, max / l) : v;
}
// Level of detail by distance: far = the whole ring and small labels, mid = cards, near = bigger cards with a preview line.
export function detailFor(dist) {
  const d = clampDist(dist);
  if (d > 5.2) return { level: "far", cards: false, scale: 0.9, snippet: false };
  if (d < 1.7) return { level: "near", cards: true, scale: 1.2, snippet: true };
  return { level: "mid", cards: true, scale: 1, snippet: false };
}
