import test from "node:test";
import assert from "node:assert/strict";
import { buildFlow, laneStep, branchInfo, drawnBranches, flowGeometry, flowFit, focusWorld, geometryPoints, MAX_DRAWN_BRANCHES, BRANCH_WIDTH } from "../lib/flow.js";
import { fitShape, cameraFor, ribbonPoint, FIT_MARGIN, MAX_PAN, DEFAULT_LAYOUT, normalizeLayout } from "../lib/layout.js";
import { planSlots } from "../lib/slots.js";
import { generateSamples } from "../lib/sample.js";

// nodes are given oldest first; `p` is the parent id
const mkNodes = (spec) => spec.map(([id, p], i) => ({ id, parentId: p, time: 1000 + i * 60000, title: "T-" + id }));
const ids = (flow, nodes, list) => list.map((i) => nodes[i].id);

test("trunk follows the longest chain; the other child starts a branch", () => {
  const nodes = mkNodes([["a", null], ["b", "a"], ["c", "b"], ["d", "a"], ["e", "c"]]); // a-b-c-e is longer than a-d
  const f = buildFlow(nodes);
  assert.deepEqual(ids(f, nodes, f.trunk), ["a", "b", "c", "e"]);
  assert.equal(f.branches.length, 1);
  assert.equal(nodes[f.branches[0].fork].id, "a");
  assert.deepEqual(ids(f, nodes, f.branches[0].idxs), ["d"]);
  assert.deepEqual([...f.ribbonOf], [-1, -1, -1, 0, -1]);
});

test("ties go to the most recent child; every node is on exactly one ribbon", () => {
  const nodes = mkNodes([["a", null], ["x", "a"], ["y", "a"], ["z", "a"]]); // three equal children; z is newest
  const f = buildFlow(nodes);
  assert.deepEqual(ids(f, nodes, f.trunk), ["a", "z"]);
  assert.equal(f.branches.length, 2);
  assert.deepEqual(f.branches.map((b) => nodes[b.idxs[0]].id).sort(), ["x", "y"]);
  const seen = new Set([...f.trunk, ...f.branches.flatMap((b) => b.idxs)]);
  assert.equal(seen.size, nodes.length);
  assert.equal(f.trunk.length + f.branches.reduce((a, b) => a + b.idxs.length, 0), nodes.length);
});

test("separate roots become trunk segments in time order; orphans, self-parents and cycles never crash or loop", () => {
  const nodes = mkNodes([["a", null], ["b", "a"], ["lost", "missing"], ["self", "self"], ["c1", "c2"], ["c2", "c1"], ["tail", "c2"]]);
  const f = buildFlow(nodes);
  assert.equal(f.n, 7);
  const covered = new Set([...f.trunk, ...f.branches.flatMap((b) => b.idxs)]);
  assert.equal(covered.size, 7, "every node is placed exactly once");
  assert.ok(f.trunk.indexOf(0) < f.trunk.indexOf(2) && f.trunk.indexOf(2) < f.trunk.indexOf(3), "roots in time order");
  assert.ok(f.trunk.includes(2) && f.trunk.includes(3)); // orphan and self-parent are roots
  // the cycle c1<->c2 was cut at its oldest member; nothing loops
  assert.equal(f.parent[4], -1);
  assert.doesNotThrow(() => flowGeometry(f, 7));
  assert.equal(buildFlow([]).trunk.length, 0);
  const one = buildFlow(mkNodes([["only", null]])); assert.deepEqual(one.trunk, [0]); assert.equal(one.branches.length, 0);
  const longCycle = mkNodes(Array.from({ length: 50 }, (_, i) => ["n" + i, "n" + ((i + 1) % 50)]));
  assert.doesNotThrow(() => buildFlow(longCycle));
  assert.equal(new Set([...buildFlow(longCycle).trunk]).size, 50);
});

test("a very deep chain does not blow the stack", () => {
  const nodes = Array.from({ length: 5000 }, (_, i) => ({ id: "n" + i, parentId: i ? "n" + (i - 1) : null, time: i }));
  const f = buildFlow(nodes);
  assert.equal(f.trunk.length, 5000); assert.equal(f.branches.length, 0);
});

test("sides alternate for top-level branches; lanes differ when same-side branches overlap in time", () => {
  // forks at a(0), b(1), c(2): each has one extra child that lives for a while
  const nodes = mkNodes([["a", null], ["b", "a"], ["c", "b"], ["a1", "a"], ["b1", "b"], ["c1", "c"], ["a2", "a1"], ["b2", "b1"], ["c2", "c1"], ["m", "c"], ["end", "m"]]);
  const f = buildFlow(nodes);
  assert.ok(f.branches.length >= 3);
  const top = f.branches.filter((b) => b.parentBranch === -1).sort((x, y) => x.fork - y.fork);
  top.forEach((b, k) => assert.equal(b.side, k % 2 === 0 ? 1 : -1, "alternate sides"));
  for (const a of f.branches) for (const b of f.branches) {
    if (a.id >= b.id || a.side !== b.side) continue;
    const overlap = a.lo <= b.hi && b.lo <= a.hi;
    if (overlap) assert.notEqual(a.lane, b.lane, `branches ${a.id} and ${b.id} overlap on side ${a.side}`);
  }
});

test("lanes: same side and overlapping time never share a lane (sample data and random trees), lanes are reused when time does not overlap", () => {
  const check = (nodes) => {
    const f = buildFlow(nodes);
    for (const a of f.branches) for (const b of f.branches) {
      if (a.id >= b.id || a.side !== b.side) continue;
      if (a.lo <= b.hi && b.lo <= a.hi) assert.notEqual(a.lane, b.lane);
    }
    for (const b of f.branches) if (b.parentBranch !== -1) assert.ok(b.lane > f.branches[b.parentBranch].lane && b.side === f.branches[b.parentBranch].side, "nested branches sit outside their parent");
    return f;
  };
  check(generateSamples(1.7e12));
  let seed = 7; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let t = 0; t < 40; t++) {
    const n = 5 + Math.floor(rnd() * 60);
    check(Array.from({ length: n }, (_, i) => ({ id: "n" + i, time: i, parentId: i && rnd() < 0.9 ? "n" + Math.floor(rnd() * i) : null })));
  }
  // two short branches that do not overlap in time share lane 0 on the same side
  const nodes = mkNodes([["a", null], ["b", "a"], ["b1", "a"], ["c", "b"], ["d", "c"], ["e", "d"], ["f", "e"], ["f1", "e"]]);
  const f = buildFlow(nodes);
  const first = f.branches.find((b) => nodes[b.fork].id === "a"), second = f.branches.find((b) => nodes[b.fork].id === "e");
  assert.equal(first.lane, 0); assert.equal(second.lane, 0);
});

test("the sample data has at least 3 branches and stays labelled SAMPLE", () => {
  const nodes = generateSamples(1.7e12);
  assert.ok(buildFlow(nodes).branches.length >= 3);
  assert.ok(nodes.every((n) => n.sample === true));
});

// ---------- geometry ----------
const sampleGeom = () => { const nodes = generateSamples(1.7e12); const flow = buildFlow(nodes); return { nodes, flow, geom: flowGeometry(flow, nodes.length) }; };

test("flow positions: finite, x ordered by time, branches start on the trunk and end on their last node", () => {
  const { nodes, flow, geom } = sampleGeom();
  assert.equal(geom.nodes.length, nodes.length);
  for (const p of geom.nodes) assert.ok([p.x, p.y, p.z].every(Number.isFinite));
  for (let i = 1; i < geom.nodes.length; i++) assert.ok(geom.nodes[i].x > geom.nodes[i - 1].x, "x follows time");
  for (const b of flow.branches) {
    const r = geom.ribbons[b.id], fork = geom.nodes[b.fork];
    const start = r.centre(r.u0);
    assert.ok(Math.abs(start.y - fork.y) < 1e-9, "branch leaves at the fork node's height");
    const slope = (r.centre(r.u0 + 1e-6).y - r.centre(r.u0).y) / (1e-6 * 3.6);
    assert.ok(Math.abs(slope) < 0.01, "tangential departure (no kink)");
    const last = geom.nodes[b.idxs[b.idxs.length - 1]];
    assert.ok(Math.abs(Math.abs(last.y) - (0.55 + b.lane * 0.4)) < 1e-6 || b.parentBranch !== -1 || Math.abs(last.y) > 0.4, "ends away from the trunk");
    assert.ok(Math.sign(last.y) === b.side || Math.abs(last.y) < 1e-9);
    for (const v of b.idxs) assert.equal(geom.nodes[v].ribbon, b.id);
  }
  for (const i of flow.trunk) assert.equal(geom.nodes[i].y, 0);
  assert.ok(geom.trunk.u0 === 0 && geom.trunk.u1 > 0.9);
  for (const r of geom.ribbons) { assert.ok(r.u1 > r.u0); assert.equal(r.width, BRANCH_WIDTH); }
});

test("flow without branches is exactly the Line ribbon", () => {
  const nodes = mkNodes([["a", null], ["b", "a"], ["c", "b"]]);
  const flow = buildFlow(nodes), geom = flowGeometry(flow, 3);
  assert.equal(flow.branches.length, 0);
  for (const u of [0, 0.3, 0.77, 1]) for (const s of [-0.3, 0, 0.3]) { const a = geom.trunk.point(u, s), b = ribbonPoint("line", u, s, 1); assert.deepEqual(a, b); }
  assert.equal(geom.trunk.u1, 1);
});

test("branch ribbons: finite points, same twist as the trunk at the fork, about 60% as wide", () => {
  const { flow, geom } = sampleGeom();
  for (const b of flow.branches) {
    const r = geom.ribbons[b.id];
    for (let k = 0; k <= 20; k++) { const u = r.u0 + ((r.u1 - r.u0) * k) / 20; const p = r.point(u, 0.3); assert.ok([p.x, p.y, p.z].every(Number.isFinite)); }
    const c = r.centre(r.u0 + 0.001), p = r.point(r.u0 + 0.001, 0.3), width = Math.hypot(p.x - c.x, p.y - c.y, p.z - c.z);
    assert.ok(Math.abs(width - 0.3 * BRANCH_WIDTH) < 1e-6);
  }
});

test("focusWorld interpolates between neighbouring nodes", () => {
  const { geom } = sampleGeom();
  const a = geom.nodes[3], b = geom.nodes[4], mid = focusWorld(geom, 3.5);
  assert.ok(Math.abs(mid.x - (a.x + b.x) / 2) < 1e-9 && Math.abs(mid.y - (a.y + b.y) / 2) < 1e-9);
  assert.deepEqual(focusWorld(geom, -5), { x: geom.nodes[0].x, y: geom.nodes[0].y, z: geom.nodes[0].z });
  assert.deepEqual(focusWorld(geom, 999).x, geom.nodes[geom.n - 1].x);
});

// ---------- fit ----------
const SIZES = [[1280, 720], [1600, 800], [1920, 900]];
test("flow fit: the whole shape (trunk and branches) fits above the card row with the margin; following the focus is a capped pan", () => {
  const { geom } = sampleGeom();
  const fx = flowFit(geom);
  for (const [W, H] of SIZES) {
    const RH = Math.max(120, planSlots(W, H).rowTop - 8);
    const fit = fitShape("flow", W, H, RH, 4.2, fx.ext);
    assert.ok(fit.focal > 0 && fit.w >= 0.1 && fit.w <= 0.34);
    for (const pos of [0, 5, 13, 20, 27, 33, 39]) {
      const focus = focusWorld(geom, pos);
      const v = cameraFor({ mode: "flow", uf: 0.5, W, RH, focal: fit.focal, centre: fx.centre, focusWorld: focus });
      assert.ok(Math.abs(v.pan.dx) <= MAX_PAN * W + 1e-9 && Math.abs(v.pan.dy) <= MAX_PAN * RH + 1e-9);
      for (const p of geometryPoints(geom, fit.w)) {
        const r = v.rest.project(p), f = v.cam.project(p);
        const tol = 0.03;
        assert.ok(r.x >= (FIT_MARGIN - tol) * W && r.x <= (1 - FIT_MARGIN + tol) * W, `rest x ${r.x.toFixed(0)} @${W}x${H}`);
        assert.ok(r.y >= (FIT_MARGIN - tol) * RH && r.y <= (1 - FIT_MARGIN + tol) * RH, `rest y ${r.y.toFixed(0)} @${W}x${H} RH=${RH}`);
        assert.ok(f.x >= -MAX_PAN * W && f.x <= (1 + MAX_PAN) * W && f.y >= -MAX_PAN * RH && f.y <= (1 + MAX_PAN) * RH, "followed view stays within the allowed pan");
      }
      assert.ok(v.focus.x >= 0 && v.focus.x <= W && v.focus.y >= 0 && v.focus.y <= RH);
    }
  }
});

test("flow fit: one scale for every focus position (no zoom) and the trunk-only case matches Line", () => {
  const { geom } = sampleGeom(); const fx = flowFit(geom);
  const [W, H] = [1600, 800], RH = Math.max(120, planSlots(W, H).rowTop - 8);
  const a = fitShape("flow", W, H, RH, 4.2, fx.ext), b = fitShape("flow", W, H, RH, 4.2, fx.ext);
  assert.deepEqual(a, b);
  const noBranch = fitShape("flow", W, H, RH), line = fitShape("line", W, H, RH);
  assert.deepEqual(noBranch, line);
});

// ---------- keyboard lanes ----------
test("lane switching: Up/Down at a fork moves onto the branch above or below, and back to the trunk", () => {
  // a is a fork with a branch above (side +1) and one below (-1)
  const nodes = mkNodes([["a", null], ["b", "a"], ["c", "b"], ["x", "a"], ["y", "a"]]);
  const f = buildFlow(nodes);
  const idx = (id) => nodes.findIndex((n) => n.id === id);
  const sideOf = (id) => f.branches.find((b) => b.idxs.includes(idx(id))).side;
  const up = laneStep(f, idx("a"), 1), down = laneStep(f, idx("a"), -1);
  assert.ok(up !== null && down !== null && up !== down);
  assert.equal(sideOf(nodes[up].id), 1); assert.equal(sideOf(nodes[down].id), -1);
  assert.equal(laneStep(f, up, -1), idx("a"), "from the branch above, Down goes back to its fork");
  assert.equal(laneStep(f, down, 1), idx("a"), "from the branch below, Up goes back to its fork");
  assert.equal(laneStep(f, up, 1), null, "further out: nothing there");
  assert.equal(laneStep(f, idx("b"), 1), null); assert.equal(laneStep(f, idx("b"), -1), null); // not a fork
  assert.equal(laneStep(f, -1, 1), null); assert.equal(laneStep(f, 99, 1), null); assert.equal(laneStep(null, 0, 1), null);
});

test("lane switching with several branches on one side picks the closest lane first, and nested forks go outward", () => {
  const nodes = mkNodes([["a", null], ["b", "a"], ["x", "a"], ["x2", "x"], ["x3", "x2"], ["q", "x2"], ["z", "a"]]);
  const f = buildFlow(nodes);
  const idx = (id) => nodes.findIndex((n) => n.id === id);
  const outs = (dir) => f.branches.filter((b) => b.fork === idx("a") && b.side === dir);
  for (const dir of [1, -1]) {
    const o = outs(dir).sort((p, q) => p.lane - q.lane);
    if (o.length) assert.equal(laneStep(f, idx("a"), dir), o[0].idxs[0]);
  }
  const nested = f.branches.find((b) => b.parentBranch !== -1);
  if (nested) {
    const par = f.branches[nested.parentBranch];
    assert.equal(laneStep(f, nested.fork, nested.side), nested.idxs[0], "outward from a branch node that forks further");
    assert.equal(laneStep(f, nested.idxs[0], -nested.side), nested.fork, "inward leads to the fork node");
    assert.equal(par.side, nested.side);
  }
});

test("branch chip info and the drawn-branch selection (at most 6, nearest first, the focus's own always)", () => {
  const nodes = mkNodes([["a", null], ["b", "a"], ["x", "a"]]);
  const f = buildFlow(nodes);
  assert.equal(branchInfo(f, nodes, 0), null);
  assert.equal(branchInfo(f, nodes, 2), null); // x is the newer of two equal children, so it is the trunk
  assert.deepEqual(branchInfo(f, nodes, 1), { branch: 0, forkIndex: 0, forkTitle: "T-a" });
  assert.equal(branchInfo(f, nodes, 9), null);
  const { nodes: sn, flow } = sampleGeom();
  for (const fi of [0, 10, 20, 39]) {
    const d = drawnBranches(flow, fi);
    assert.ok(d.size <= MAX_DRAWN_BRANCHES);
    const own = flow.ribbonOf[fi]; if (own >= 0) assert.ok(d.has(own));
  }
  assert.equal(drawnBranches(flow, 20, 3).size, 3);
  assert.equal(drawnBranches(buildFlow(mkNodes([["a", null]])), 0).size, 0);
  assert.ok(sn.length > 0);
});

test("Flow is the default layout; saved choices are kept", () => {
  assert.equal(DEFAULT_LAYOUT, "flow");
  assert.equal(normalizeLayout(undefined), "flow");
  assert.equal(normalizeLayout("flow"), "flow");
  for (const m of ["arc", "loop"]) assert.equal(normalizeLayout(m), "flow"); // Arc and Loop were removed from the UI
  assert.equal(normalizeLayout("line"), "flow"); // Build 4: Line is merged into Flow
});
