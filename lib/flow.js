// Pure "Flow" layout: a time line (the trunk) that branches into arcs. No DOM, no drawing.
// nodes: oldest first (as the strip holds them), each { id, parentId, time, title }.
// Everything is index based (position in that array). Missing parents, self-parents and
// cycles are tolerated: they just make a node a root.
import { TAU, clamp, makeCamera } from "./mobius.js";
import { ribbonPoint, ribbonSample, nodeU, modeView, LINE_LEN } from "./layout.js";

export const MAX_DRAWN_BRANCHES = 6;
export const BRANCH_WIDTH = 0.6;   // branch ribbons are about 60% as wide as the trunk
export const BRANCH_REACH = 0.55;  // distance from the trunk of the first lane (world units)
export const LANE_STEP = 0.4;      // extra distance per lane

// ---------- trunk and branches ----------
export function buildFlow(nodes) {
  const n = nodes.length;
  const idxOf = new Map();
  nodes.forEach((x, i) => idxOf.set(x.id, i));
  const parent = new Int32Array(n).fill(-1);
  for (let i = 0; i < n; i++) {
    const p = nodes[i].parentId != null ? idxOf.get(nodes[i].parentId) : undefined;
    if (p !== undefined && p !== i) parent[i] = p;
  }
  // break cycles: every node has at most one parent, so each component has at most one cycle;
  // cut the link of the oldest member
  const state = new Uint8Array(n);
  for (let s0 = 0; s0 < n; s0++) {
    if (state[s0]) continue;
    const path = [];
    let cur = s0;
    while (cur !== -1 && state[cur] === 0) { state[cur] = 1; path.push(cur); cur = parent[cur]; }
    if (cur !== -1 && state[cur] === 1) {
      const members = path.slice(path.indexOf(cur));
      parent[Math.min(...members)] = -1;
    }
    for (const q of path) state[q] = 2;
  }
  const children = Array.from({ length: n }, () => []);
  for (let i = 0; i < n; i++) if (parent[i] !== -1) children[parent[i]].push(i);
  const roots = [];
  for (let i = 0; i < n; i++) if (parent[i] === -1) roots.push(i);

  // depth = number of nodes on the longest path down (iterative, parents before children in `order`)
  const order = [];
  const stack = [...roots].reverse();
  while (stack.length) { const v = stack.pop(); order.push(v); for (const c of children[v]) stack.push(c); }
  const depth = new Int32Array(n);
  for (let k = order.length - 1; k >= 0; k--) {
    const v = order[k];
    let best = 0;
    for (const c of children[v]) best = Math.max(best, depth[c]);
    depth[v] = best + 1;
  }
  // main child: the chain with the most nodes; tie: the most recent (later time, then later index)
  const mainChild = (v) => {
    let best = -1;
    for (const c of children[v]) {
      if (best === -1 || depth[c] > depth[best] || (depth[c] === depth[best] && (nodes[c].time > nodes[best].time || (nodes[c].time === nodes[best].time && c > best)))) best = c;
    }
    return best;
  };
  const chainFrom = (start) => { const out = []; for (let v = start; v !== -1; v = mainChild(v)) out.push(v); return out; };

  const trunk = [];
  const ribbonOf = new Int32Array(n).fill(-1);
  const branches = [];
  const addBranches = (chain, parentBranch) => { // every non-main child of a chain node starts a branch
    for (const v of chain) {
      const mc = mainChild(v);
      for (const c of children[v]) if (c !== mc) branches.push({ id: -1, fork: v, idxs: chainFrom(c), parentBranch, level: 0, side: 1, lane: 0 });
    }
  };
  for (const r of roots) { const chain = chainFrom(r); trunk.push(...chain); addBranches(chain, -1); } // roots: trunk segments in time order
  // branches can nest: keep scanning the branches created so far
  for (let k = 0; k < branches.length; k++) {
    const b = branches[k];
    b.id = k;
    b.idxs.forEach((v) => { ribbonOf[v] = k; });
    const before = branches.length;
    addBranches(b.idxs, k);
    for (let j = before; j < branches.length; j++) branches[j].level = b.level + 1;
  }
  // sides: top-level branches alternate above/below in time order; nested ones continue outward
  let flip = 1;
  const byFork = branches.filter((b) => b.parentBranch === -1).sort((a, b) => a.fork - b.fork || a.id - b.id);
  for (const b of byFork) { b.side = flip; flip = -flip; }
  for (const b of branches) if (b.parentBranch !== -1) b.side = 0;
  for (const b of branches) { let r = b; while (r.parentBranch !== -1) r = branches[r.parentBranch]; if (b.parentBranch !== -1) b.side = r.side; }
  for (const b of branches) { b.lo = Math.min(b.fork, ...b.idxs); b.hi = Math.max(b.fork, ...b.idxs); }
  // lanes: same side + overlapping in time -> different lanes; nested branches sit outside their parent
  const placed = [];
  const order2 = [...branches].sort((a, b) => a.level - b.level || a.lo - b.lo || a.id - b.id);
  for (const b of order2) {
    let lane = b.parentBranch === -1 ? 0 : branches[b.parentBranch].lane + 1;
    for (;; lane++) {
      if (!placed.some((c) => c.side === b.side && c.lane === lane && c.lo <= b.hi && b.lo <= c.hi)) break;
    }
    b.lane = lane;
    placed.push(b);
  }
  const forksAt = new Map();
  for (const b of branches) { if (!forksAt.has(b.fork)) forksAt.set(b.fork, []); forksAt.get(b.fork).push(b.id); }
  return { n, parent, trunk, branches, ribbonOf, forksAt };
}

// ---------- keyboard: move between lanes ----------
// dir: +1 = up (above the trunk), -1 = down. Returns the node index to focus, or null.
export function laneStep(flow, i, dir) {
  if (!flow || i < 0 || i >= flow.n) return null;
  const rb = flow.ribbonOf[i];
  if (rb >= 0) {
    const b = flow.branches[rb];
    if (dir === -b.side) return b.fork; // towards the trunk: back to where this branch left
  }
  const outs = (flow.forksAt.get(i) || []).map((id) => flow.branches[id]).filter((b) => b.side === dir).sort((a, b) => a.lane - b.lane || a.id - b.id);
  return outs.length ? outs[0].idxs[0] : null;
}

// What the "Branch from ..." chip needs for the focused node (or null on the trunk).
export function branchInfo(flow, nodes, i) {
  if (!flow || i < 0 || i >= flow.n) return null;
  const rb = flow.ribbonOf[i];
  if (rb < 0) return null;
  const b = flow.branches[rb];
  return { branch: rb, forkIndex: b.fork, forkTitle: nodes[b.fork] ? nodes[b.fork].title || nodes[b.fork].url || "" : "" };
}

// The branches to draw as ribbons: the ones nearest the focus (the focus's own always included);
// the others are drawn as short stubs.
export function drawnBranches(flow, focusIdx, max = MAX_DRAWN_BRANCHES) {
  const dist = (b) => (focusIdx < b.lo ? b.lo - focusIdx : focusIdx > b.hi ? focusIdx - b.hi : 0);
  const own = flow.ribbonOf[focusIdx];
  const ids = [...flow.branches].sort((a, b) => dist(a) - dist(b) || a.id - b.id).map((b) => b.id);
  const out = new Set(ids.slice(0, max));
  if (own >= 0 && !out.has(own)) { out.delete(ids[Math.min(max, ids.length) - 1]); out.add(own); }
  return out;
}

// ---------- geometry ----------
const WAVE = (u) => 0.22 * Math.sin(u * TAU * 1.25);   // the same gentle wave the Line ribbon has
const smooth = (t) => { const x = clamp(t, 0, 1); return x * x * (3 - 2 * x); }; // zero slope at both ends: tangential departure

// World geometry. x follows time (as in Line), the trunk is the Line ribbon, a branch leaves
// its fork node tangentially and curves away (above or below) as an arc ending at its last node.
export function flowGeometry(flow, n) {
  const U = (i) => nodeU(i, n);
  const yNode = new Float64Array(n);
  const ribbons = new Array(flow.branches.length);
  const lastTrunk = flow.trunk.length ? flow.trunk[flow.trunk.length - 1] : -1;
  const trunkEnd = lastTrunk === n - 1 || lastTrunk < 0 ? 1 : Math.min(1, U(lastTrunk) + 0.05);
  const centreY = (b, u) => { const t = (u - b.u0) / (b.uEnd - b.u0); return b.y0 + (b.yEnd - b.y0) * smooth(t); }; // reaches its end at the last node
  const order = [...flow.branches].sort((a, b) => a.level - b.level || a.id - b.id);
  for (const b of order) {
    const ids = b.idxs;
    const uFork = U(b.fork), uFirst = U(ids[0]), uLast = U(ids[ids.length - 1]);
    const u0 = Math.min(uFork, uFirst), u1 = Math.max(uLast, u0 + 0.03);
    const rec = { id: b.id, u0, uEnd: u1, u1: u1 + 0.012, y0: yNode[b.fork], yEnd: b.side * (BRANCH_REACH + b.lane * LANE_STEP), width: BRANCH_WIDTH, kind: "branch" };
    rec.centre = (u) => ({ x: (u - 0.5) * LINE_LEN, y: centreY(rec, u), z: WAVE(u) });
    rec.point = (u, sOff = 0) => {
      const e = 0.003, a = rec.centre(u - e), c = rec.centre(u + e);
      const tx = c.x - a.x, ty = c.y - a.y, len = Math.hypot(tx, ty) || 1;
      const nx = -ty / len, ny = tx / len, phi = Math.PI * u, cph = Math.cos(phi), sph = Math.sin(phi);
      const m = rec.centre(u), k = sOff * rec.width;
      return { x: m.x + k * cph * nx, y: m.y + k * cph * ny, z: m.z + k * sph };
    };
    ribbons[b.id] = rec;
    for (const v of ids) yNode[v] = centreY(rec, U(v));
  }
  const trunk = { id: -1, u0: 0, u1: trunkEnd, width: 1, kind: "trunk", centre: (u) => ribbonSample("line", u).c, point: (u, sOff = 0) => ribbonPoint("line", u, sOff, 1) };
  const nodes = [];
  for (let i = 0; i < n; i++) {
    const rid = flow.ribbonOf[i], u = U(i), r = rid >= 0 ? ribbons[rid] : trunk;
    const c = rid >= 0 ? r.centre(u) : { x: (u - 0.5) * LINE_LEN, y: 0, z: WAVE(u) };
    nodes.push({ i, u, ribbon: rid, x: c.x, y: c.y, z: c.z });
  }
  const centreAt = (i, du = 0) => { const nd = nodes[i], r = nd.ribbon >= 0 ? ribbons[nd.ribbon] : trunk; return r.centre(nd.u + du); };
  return { n, trunk, ribbons, nodes, centreAt };
}

// The point the camera follows for a fractional position (between two neighbours in time).
export function focusWorld(geom, pos) {
  const n = geom.n;
  if (!n) return { x: 0, y: 0, z: 0 };
  const p = clamp(pos, 0, n - 1), i = Math.floor(p), f = p - i, a = geom.nodes[i], b = geom.nodes[Math.min(n - 1, i + 1)];
  return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, z: a.z + (b.z - a.z) * f };
}

// All ribbon outline points of a geometry (both edges), for fitting and tests.
export function geometryPoints(geom, w, perRibbon = 72) {
  const out = [];
  const all = [geom.trunk, ...geom.ribbons];
  for (const r of all) for (let k = 0; k <= perRibbon; k++) {
    const u = r.u0 + ((r.u1 - r.u0) * k) / perRibbon;
    out.push(r.point(u, -w), r.point(u, w), r.centre(u));
  }
  return out;
}

// World centre of the whole shape, and an extents function for fitShape (focal 1, centred).
export function flowFit(geom, dist = 4.2) {
  const pts = geometryPoints(geom, 0, 48);
  const lo = { x: Infinity, y: Infinity, z: Infinity }, hi = { x: -Infinity, y: -Infinity, z: -Infinity };
  for (const p of pts) for (const a of ["x", "y", "z"]) { lo[a] = Math.min(lo[a], p[a]); hi[a] = Math.max(hi[a], p[a]); }
  const centre = { x: (lo.x + hi.x) / 2, y: (lo.y + hi.y) / 2, z: (lo.z + hi.z) / 2 };
  const cache = new Map();
  const ext = (w) => {
    const key = w.toFixed(3);
    if (cache.has(key)) return cache.get(key);
    const cam = makeCamera({ focusPoint: centre, yaw: 0, pitch: modeView("flow").pitch, dist, focal: 1, width: 0, height: 0, pan: 1 });
    let ex = 1e-6, ey = 1e-6;
    for (const p of geometryPoints(geom, w, 60)) { const q = cam.project(p); ex = Math.max(ex, Math.abs(q.x)); ey = Math.max(ey, Math.abs(q.y)); }
    const out = { ex, ey };
    cache.set(key, out);
    return out;
  };
  return { centre, ext };
}

// The hint in Flow when the loaded pages have no branches (it vanishes as soon as one exists).
export const flowNoteVisible = ({ mode, branchCount, nodeCount }) => mode === "flow" && nodeCount > 0 && branchCount === 0;
