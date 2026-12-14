// The 3D Moebius view: a real solid ribbon rendered with raw WebGL (no library), with lighting, reflections, glowing edges,
// memory nodes on the surface, links between connected pages, a travelling light and a camera that follows the timeline.
// The wheel travels through time (same inertia and snapping as the Strip), drag orbits, Ctrl+wheel / pinch / + - zoom.
// This file is loaded lazily; if WebGL is not available or a shader fails, onFail() is called and the dashboard shows the Strip.
import { buildMesh, placeNodes, buildLinks, cameraPose, viewProjection, project, pickNode, particles, uOfProgress, zoomDist, DIST_DEFAULT, DIST_MIN, DIST_MAX, bezier3, add, scale, pointUnderCursor, anchorPan, fadePan, detailFor, zoomPercent } from "./lib/mobius3d.js";
import { STRIP_VS, STRIP_FS, POINTS_VS, POINTS_FS, LINES_VS, LINES_FS } from "./lib/mobius3dshaders.js";
import { makeMotion, stepMotion, addVelocity, stepNodes, easeTo, isMotionIdle } from "./lib/motion.js";
import { wheelAmount, wheelSteps } from "./lib/input.js";
import { dampTo, normalizePointer } from "./lib/pointer.js";
import { orbitFor, bobFor, trailPhase, trailPoints, scalePointer, TOUCH_GAIN } from "./lib/camera3d.js";
import { wheelFactor } from "./lib/zoom.js";
import { createFlyer, flightDuration, pulseAt, PULSE_MS } from "./lib/flyto.js";
import { hueFor } from "./lib/bubbles.js";

const hexToRgb = (h, d = [0.04, 0.02, 0.016]) => { const m = /^#?([0-9a-f]{6})$/i.exec(String(h).trim()); return m ? [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255) : d; };

export function initMobius3d({ canvas, hud, getTheme, isEffects, getMarks, getShot = async () => null, onSelect, onOpen, onFail, onTravel = () => {}, onZoomChange = () => {} }) {
  const gl = canvas.getContext("webgl", { antialias: true, alpha: false, powerPreference: "high-performance" }) || canvas.getContext("experimental-webgl");
  if (!gl) throw new Error("WebGL is not available in this browser");
  const reduceMq = matchMedia("(prefers-reduced-motion: reduce)");
  const reduce = () => reduceMq.matches;
  const hctx = hud.getContext("2d");

  // ---- programs
  function program(vs, fs, name) {
    const mk = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`${name} shader: ${String(gl.getShaderInfoLog(s)).slice(0, 160)}`); return s; };
    const p = gl.createProgram();
    gl.attachShader(p, mk(gl.VERTEX_SHADER, vs)); gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`${name} program: ${String(gl.getProgramInfoLog(p)).slice(0, 160)}`);
    const u = {}, a = {};
    for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) { const info = gl.getActiveUniform(p, i); u[info.name] = gl.getUniformLocation(p, info.name); }
    for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_ATTRIBUTES); i < n; i++) { const info = gl.getActiveAttrib(p, i); a[info.name] = gl.getAttribLocation(p, info.name); }
    return { p, u, a };
  }
  const strip = program(STRIP_VS, STRIP_FS, "strip"), pts = program(POINTS_VS, POINTS_FS, "points"), lns = program(LINES_VS, LINES_FS, "lines");

  // ---- static geometry
  const mesh = buildMesh({ N: 240, K: 6 });
  const buf = (data, target = gl.ARRAY_BUFFER, usage = gl.STATIC_DRAW) => { const b = gl.createBuffer(); gl.bindBuffer(target, b); gl.bufferData(target, data, usage); return b; };
  const bPos = buf(mesh.positions), bNor = buf(mesh.normals), bUV = buf(mesh.uvs), bIdx = buf(mesh.indices, gl.ELEMENT_ARRAY_BUFFER);
  const pData = particles(420, 7);
  const bPart = buf(new Float32Array(pData.length / 5 * 9), gl.ARRAY_BUFFER, gl.STATIC_DRAW);
  const bDyn = gl.createBuffer(), bLines = gl.createBuffer();

  // ---- state
  let nodes = [], placed = [], links = [], idIndex = new Map();
  let m = makeMotion(0), active = false, failed = false, raf = 0, lastT = 0, lastDraw = 0, linksDirty = true, lineCount = 0;
  let fu = Math.PI, dist = DIST_DEFAULT, distTarget = DIST_DEFAULT, userYaw = 0, userPitch = 0, yawT = 0, pitchT = 0;
  let pan = [0, 0, 0], panT = [0, 0, 0], zoomStamp = -1e9; // pan: the view slides towards the cursor when zooming; zoomStamp: a click right after a zoom is not a selection
  let ptr = { x: 0, y: 0 }, ptrTarget = { x: 0, y: 0 };
  let lastOrbit = 0;
  let drag = null, moved = false, hoverId = null, W = 1, H = 1, dpr = 1, lastPose = null, lastVP = null, lastFocusId = null;
  const touches = new Map();
  const flyer = createFlyer();
  let flight = 0, pulse = null; // flight: 0..1 progress of a search fly-to (dips the camera back a little); pulse: { id, start }
  let cardRects = [];
  const thumbs = new Map(); // node id -> ImageBitmap | "pending" | null
  let pinch0 = 0;
  const fail = (e) => { if (failed) return; failed = true; try { onFail(e); } catch {} };

  // ---- sizing
  function resize() {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    const r = canvas.getBoundingClientRect();
    W = Math.max(1, Math.round(r.width)); H = Math.max(1, Math.round(r.height));
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    hud.width = Math.round(W * dpr); hud.height = Math.round(H * dpr);
    hctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    schedule();
  }

  // ---- particles are static; their colour depends on the theme, so the buffer is filled when the theme is known
  let partTheme = null;
  function fillParticles(dark) {
    if (partTheme === dark) return;
    partTheme = dark;
    const n = pData.length / 5, out = new Float32Array(n * 9);
    for (let i = 0; i < n; i++) {
      const warm = i % 5 === 0;
      const c = dark ? (warm ? [1, 0.7, 0.35] : [0.6, 0.7, 1]) : (warm ? [0.7, 0.35, 0.05] : [0.25, 0.25, 0.7]);
      out.set([pData[i * 5], pData[i * 5 + 1], pData[i * 5 + 2], c[0], c[1], c[2], dark ? 0.55 : 0.5, pData[i * 5 + 3] * 3.2, pData[i * 5 + 4]], i * 9);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, bPart); gl.bufferData(gl.ARRAY_BUFFER, out, gl.STATIC_DRAW);
  }

  // ---- data
  function rebuildLinks() {
    linksDirty = false;
    const fi = Math.round(m.pos);
    const focusId = nodes[fi] ? nodes[fi].id : null;
    const marks = getMarks();
    const dark = getTheme() === "dark";
    const verts = [];
    for (const l of links) {
      const near = Math.min(Math.abs(idIndex.get(l.from) - fi), Math.abs(idIndex.get(l.to) - fi)) <= 8;
      if (!near && l.from !== marks.selected && l.to !== marks.selected) continue; // only the links around the focus: the rest would be clutter
      const hot = l.from === focusId || l.to === focusId || l.from === marks.selected || l.to === marks.selected;
      const c = hot ? (dark ? [0.5, 0.95, 1, 0.9] : [0.0, 0.5, 0.7, 0.9]) : (dark ? [1, 0.7, 0.35, 0.38] : [0.7, 0.35, 0.05, 0.4]);
      for (let k = 0; k < l.points.length - 1; k++) verts.push(...l.points[k], ...c, ...l.points[k + 1], ...c);
    }
    lineCount = verts.length / 7;
    gl.bindBuffer(gl.ARRAY_BUFFER, bLines); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.DYNAMIC_DRAW);
  }
  function setNodes(list) {
    const keep = nodes[Math.round(m.pos)] ? nodes[Math.round(m.pos)].id : null;
    nodes = list; placed = placeNodes(list); links = buildLinks(list, placed);
    idIndex = new Map(list.map((n, i) => [n.id, i]));
    const at = keep != null && idIndex.has(keep) ? idIndex.get(keep) : Math.max(0, list.length - 1);
    m = makeMotion(Math.min(at, Math.max(0, list.length - 1)));
    linksDirty = true; lastFocusId = null;
    schedule();
  }

  // ---- drawing
  function draw(now) {
    const tSec = now / 1000, dark = getTheme() === "dark", fx = isEffects() && !reduce();
    const n = nodes.length, progress = n > 1 ? m.pos / (n - 1) : 0.5;
    const orbit = fx ? orbitFor(progress).yaw * 1.6 : 0;
    const pose = cameraPose({ focusU: fu, dist, userYaw, userPitch, orbit, lean: fx ? ptr : { x: 0, y: 0 }, pan });
    const vp = viewProjection(pose, W, H, showCards() ? 0.34 : 0);
    lastPose = pose; lastVP = vp; lastOrbit = orbit;
    const css = getComputedStyle(document.documentElement);
    const bg = hexToRgb(css.getPropertyValue("--bg"));
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(bg[0], bg[1], bg[2], 1); gl.clearDepth(1);
    gl.depthMask(true); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.disable(gl.BLEND);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    // the strip: a translucent glass ribbon, drawn back faces first, then front faces
    gl.useProgram(strip.p); gl.enable(gl.CULL_FACE);
    const bind = (b, loc, size) => { if (loc < 0) return; gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0); };
    bind(bPos, strip.a.aPos, 3); bind(bNor, strip.a.aNormal, 3); bind(bUV, strip.a.aUV, 3);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, bIdx);
    const light = [pose.eye[0] * 0.6 + ptr.x * 1.2, pose.eye[1] * 0.6 - ptr.y * 0.2, pose.eye[2] + 1.4 - ptr.y * 1.1];
    gl.uniformMatrix4fv(strip.u.uVP, false, new Float32Array(vp));
    gl.uniform3fv(strip.u.uEye, pose.eye); gl.uniform3fv(strip.u.uLight, light);
    gl.uniform1f(strip.u.uTime, fx ? tSec : 0); gl.uniform1f(strip.u.uFocusU, fu); gl.uniform1f(strip.u.uGlow, n ? 1 : 0.2);
    gl.uniform3fv(strip.u.uColA, [0.03, 0.07, 0.26]); gl.uniform3fv(strip.u.uColB, [0.20, 0.07, 0.36]);
    gl.uniform3fv(strip.u.uCyan, [0.25, 0.85, 1.0]); gl.uniform3fv(strip.u.uAmber, [1.0, 0.62, 0.2]);
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
    gl.cullFace(gl.FRONT); gl.drawElements(gl.TRIANGLES, mesh.indices.length, gl.UNSIGNED_SHORT, 0);
    gl.cullFace(gl.BACK); gl.drawElements(gl.TRIANGLES, mesh.indices.length, gl.UNSIGNED_SHORT, 0);
    gl.disableVertexAttribArray(strip.a.aPos); gl.disableVertexAttribArray(strip.a.aNormal); gl.disableVertexAttribArray(strip.a.aUV);
    gl.disable(gl.CULL_FACE);

    // glow layers: additive on dark, normal blending on light
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    if (linksDirty || lastFocusId !== (nodes[Math.round(m.pos)] || {}).id) { lastFocusId = (nodes[Math.round(m.pos)] || {}).id; rebuildLinks(); }
    if (lineCount) {
      gl.useProgram(lns.p); gl.uniformMatrix4fv(lns.u.uVP, false, new Float32Array(vp));
      gl.bindBuffer(gl.ARRAY_BUFFER, bLines);
      gl.enableVertexAttribArray(lns.a.aPos); gl.vertexAttribPointer(lns.a.aPos, 3, gl.FLOAT, false, 28, 0);
      gl.enableVertexAttribArray(lns.a.aColor); gl.vertexAttribPointer(lns.a.aColor, 4, gl.FLOAT, false, 28, 12);
      gl.drawArrays(gl.LINES, 0, lineCount);
      gl.disableVertexAttribArray(lns.a.aPos); gl.disableVertexAttribArray(lns.a.aColor);
    }
    // points: particles, then nodes and comets
    gl.useProgram(pts.p); gl.uniformMatrix4fv(pts.u.uVP, false, new Float32Array(vp)); gl.uniform1f(pts.u.uTime, fx ? tSec : 0);
    const bindPts = (b) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.enableVertexAttribArray(pts.a.aPos); gl.vertexAttribPointer(pts.a.aPos, 3, gl.FLOAT, false, 36, 0);
      gl.enableVertexAttribArray(pts.a.aColor); gl.vertexAttribPointer(pts.a.aColor, 4, gl.FLOAT, false, 36, 12);
      gl.enableVertexAttribArray(pts.a.aSizePhase); gl.vertexAttribPointer(pts.a.aSizePhase, 2, gl.FLOAT, false, 36, 28);
    };
    const pxScale = 2.3 * dpr * Math.min(1.8, Math.max(0.6, H / 800)); // point sizes are tuned for an 800 px tall view at the default distance
    fillParticles(dark);
    gl.uniform1f(pts.u.uScale, pxScale * 0.6); gl.uniform1f(pts.u.uTwinkle, fx ? 0.6 : 0);
    bindPts(bPart); gl.drawArrays(gl.POINTS, 0, pData.length / 5);

    const marks = getMarks();
    const fi = Math.round(m.pos);
    const dyn = [];
    placed.forEach((p, i) => {
      const nd = nodes[i], sel = marks.selected === p.id, hov = hoverId === p.id, foc = i === fi, found = marks.found && marks.found.has(p.id);
      const near = Math.abs(i - m.pos);
      const bob = fx && !(sel || foc) ? bobFor(tSec, i, 1, 0.018) : 0;
      const lift = (foc || sel ? 0.05 : 0) + bob;
      const P = add(p.pos, scale(p.normal, lift));
      const c = foc || sel ? (dark ? [0.5, 0.95, 1] : [0.0, 0.5, 0.75]) : found ? [0.3, 0.9, 0.8] : hov ? [1, 0.85, 0.5] : dark ? [1, 0.82, 0.54] : [0.8, 0.45, 0.05];
      const pl = pulse && pulse.id === p.id ? pulseAt(pulse.start, now) : { on: false, phase: 0, strength: 0 };
      const size = (foc || sel ? 24 : hov ? 18 : found ? 15 : 12) * (1 + 0.15 * Math.max(0, 1 - near / 8)) * (1 + (pl.on ? 1.6 * pl.strength * (0.6 + 0.4 * Math.sin(pl.phase * 6.2832)) : 0));
      dyn.push(...P, c[0], c[1], c[2], foc || sel || hov || pl.on ? 1 : found ? 0.8 : 0.7, size, i * 0.7);
    });
    // comets: small lights running along the links near the focus
    if (fx) for (const l of links) {
      const ia = idIndex.get(l.from), ib = idIndex.get(l.to);
      if (Math.min(Math.abs(ia - m.pos), Math.abs(ib - m.pos)) > 7) continue;
      const hot = ia === fi || ib === fi;
      for (const tp of trailPoints(trailPhase(tSec, ia * 31 + ib, hot ? 0.7 : 0.45), 5)) {
        const q = bezier3(placed[ia].pos, l.control, placed[ib].pos, tp.t);
        const c = hot ? [0.5, 0.95, 1] : [1, 0.82, 0.54];
        dyn.push(...q, c[0], c[1], c[2], tp.a * (hot ? 0.95 : 0.6), (hot ? 6 : 4.5) * tp.r, 0);
      }
    }
    if (dyn.length) {
      gl.bindBuffer(gl.ARRAY_BUFFER, bDyn); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(dyn), gl.DYNAMIC_DRAW);
      gl.uniform1f(pts.u.uScale, pxScale * 1.4); gl.uniform1f(pts.u.uTwinkle, 0);
      bindPts(bDyn); gl.drawArrays(gl.POINTS, 0, dyn.length / 9);
    }
    gl.disableVertexAttribArray(pts.a.aPos); gl.disableVertexAttribArray(pts.a.aColor); gl.disableVertexAttribArray(pts.a.aSizePhase);
    gl.disable(gl.BLEND); gl.depthMask(true);
    drawHud(pose, vp, dark, marks, fi, css);
  }

  // ---- page cards on top (2D, so they always face the camera and stay readable): the focused page and its neighbours
  const cardsOn = () => W >= 700 && H >= 460;
  const showCards = () => cardsOn() && detailFor(dist).cards; // zoomed far out the ring shows alone
  const loadThumb = (nd) => {
    if (!nd.hasShot || thumbs.has(nd.id)) return;
    thumbs.set(nd.id, "pending");
    Promise.resolve(getShot(nd.id)).then((blob) => (blob ? createImageBitmap(blob, { resizeWidth: 220, resizeQuality: "low" }) : null)).then((bm) => { thumbs.set(nd.id, bm || null); schedule(); }).catch(() => thumbs.set(nd.id, null));
  };
  const wrap = (text, maxW, lines) => {
    const words = String(text).split(/\s+/); const out = []; let cur = "";
    for (const w of words) {
      const t = cur ? cur + " " + w : w;
      if (hctx.measureText(t).width <= maxW || !cur) cur = t; else { out.push(cur); cur = w; if (out.length === lines - 1) break; }
    }
    if (out.length < lines && cur) out.push(cur);
    const used = out.join(" ");
    if (used.length < String(text).length - 1 && out.length) { let l = out[out.length - 1]; while (l.length > 1 && hctx.measureText(l + "…").width > maxW) l = l.slice(0, -1); out[out.length - 1] = l + "…"; }
    return out.slice(0, lines);
  };
  function drawCard(i, k, x, y, w, h, vp, pose, css, marks, lv = { snippet: false }) {
    const nd = nodes[i], p = placed[i];
    const strong = k === 0, hue = hueFor(String((nd.url || "").replace(/^https?:\/\//, "").split("/")[0]));
    const ink = css.getPropertyValue("--ink").trim() || "#f4e8da";
    loadThumb(nd);
    // leader from the card to its dot on the ribbon
    const sp = project(vp, p.pos, W, H);
    if (sp.front) { hctx.globalAlpha = strong ? 0.75 : 0.3; hctx.strokeStyle = strong ? "#7ff3ff" : "#ffcf8a"; hctx.lineWidth = strong ? 1.4 : 1; hctx.beginPath(); hctx.moveTo(x + w / 2, y); hctx.lineTo(sp.x, sp.y); hctx.stroke(); }
    hctx.globalAlpha = strong ? 1 : 0.88;
    hctx.fillStyle = "rgba(14,9,20,0.9)"; hctx.strokeStyle = strong ? "rgba(127,243,255,0.9)" : "rgba(255,180,90,0.45)"; hctx.lineWidth = strong ? 2 : 1;
    hctx.beginPath(); hctx.roundRect ? hctx.roundRect(x, y, w, h, 12) : hctx.rect(x, y, w, h); hctx.fill(); hctx.stroke();
    if (marks.selected === nd.id) { hctx.strokeStyle = "#a78bfa"; hctx.lineWidth = 2.5; hctx.stroke(); }
    const tw = strong ? 104 : 80, th = tw * 0.75, tx = x + 10, ty = y + 10;
    const bm = thumbs.get(nd.id);
    hctx.save(); hctx.beginPath(); hctx.roundRect ? hctx.roundRect(tx, ty, tw, th, 8) : hctx.rect(tx, ty, tw, th); hctx.clip();
    if (bm && bm !== "pending") { const sc = Math.max(tw / bm.width, th / bm.height); hctx.drawImage(bm, tx + (tw - bm.width * sc) / 2, ty + (th - bm.height * sc) / 2, bm.width * sc, bm.height * sc); }
    else { hctx.fillStyle = `hsl(${hue} 50% 26%)`; hctx.fillRect(tx, ty, tw, th); hctx.fillStyle = `hsl(${hue} 80% 82%)`; hctx.font = `700 ${th * 0.5}px system-ui, sans-serif`; hctx.textAlign = "center"; hctx.textBaseline = "middle"; hctx.fillText(String(nd.title || nd.url || "?").trim().charAt(0).toUpperCase(), tx + tw / 2, ty + th / 2); hctx.textAlign = "left"; }
    hctx.restore();
    const lx = tx + tw + 10, maxW = x + w - lx - 10;
    hctx.fillStyle = ink; hctx.textBaseline = "top"; hctx.font = `${strong ? 700 : 600} ${strong ? 14 : 12.5}px system-ui, sans-serif`;
    const lines = wrap(nd.title || nd.url || "", maxW, strong ? 3 : 2);
    lines.forEach((l, n) => hctx.fillText(l, lx, y + 10 + n * (strong ? 17 : 15.5)));
    if (lv.snippet && nd.snippet) { hctx.globalAlpha *= 0.7; hctx.font = "11.5px system-ui, sans-serif"; wrap(nd.snippet, w - 20, 2).forEach((l, n) => hctx.fillText(l, tx, ty + th + 8 + n * 14)); hctx.globalAlpha = strong ? 1 : 0.88; } // zoomed in: a preview line
    hctx.globalAlpha *= 0.72; hctx.font = `${strong ? 12 : 11}px system-ui, sans-serif`;
    const dom = String((nd.url || "").replace(/^https?:\/\//, "").split("/")[0]), when = new Date(nd.time).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" });
    hctx.fillText(dom.slice(0, 28), lx, y + h - (strong ? 40 : 36)); hctx.fillText(when, lx, y + h - (strong ? 24 : 21));
    hctx.globalAlpha = 1;
    cardRects.push({ i, id: nd.id, x, y, w, h });
  }
  function drawHud(pose, vp, dark, marks, fi, css) {
    hctx.clearRect(0, 0, W, H);
    cardRects = [];
    if (!nodes.length) return;
    const panel = css.getPropertyValue("--panel").trim() || "#120a06";
    const lv = detailFor(dist);
    if (showCards()) {
      const half = W >= 1250 ? 2 : 1;
      const cw = (k) => Math.round((k === 0 ? 300 : 232) * lv.scale), ch = (k) => Math.round((k === 0 ? 124 : 104) * lv.scale) + (lv.snippet ? 30 : 0), gap = 14;
      const ks = []; for (let k = -half; k <= half; k++) if (nodes[fi + k]) ks.push(k);
      const total = ks.reduce((a, k) => a + cw(k), 0) + gap * (ks.length - 1);
      let x = (W - total) / 2;
      const placedCards = ks.map((k) => { const r = { k, x, w: cw(k), h: ch(k) }; x += cw(k) + gap; return r; });
      for (const c of placedCards.sort((a, b) => Math.abs(b.k) - Math.abs(a.k))) drawCard(fi + c.k, c.k, c.x, H - c.h - (c.k === 0 ? 26 : 18), c.w, c.h, vp, pose, css, marks, lv);
    } else {
      const s = project(vp, placed[fi].pos, W, H), nd = nodes[fi];
      if (s.front) { hctx.font = "600 13px system-ui, sans-serif"; hctx.fillStyle = css.getPropertyValue("--ink").trim() || "#f4e8da"; hctx.textBaseline = "top"; hctx.fillText(String(nd.title || nd.url || "").slice(0, 40), 10, H - 38); hctx.font = "11.5px system-ui, sans-serif"; hctx.fillText(new Date(nd.time).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" }), 10, H - 20); }
    }
    // the hovered dot's title (when it is not one of the cards) and the search pulse ring
    const ringAt = (id, color, r, a) => { const i = idIndex.get(id); if (i === undefined) return; const s = project(vp, placed[i].pos, W, H); if (!s.front) return; hctx.globalAlpha = a; hctx.strokeStyle = color; hctx.lineWidth = 2.5; hctx.beginPath(); hctx.arc(s.x, s.y, r, 0, Math.PI * 2); hctx.stroke(); hctx.globalAlpha = 1; };
    if (marks.selected) ringAt(marks.selected, "#a78bfa", 16, 1);
    if (pulse) { const pl = pulseAt(pulse.start, performance.now()); if (pl.on) ringAt(pulse.id, "#7ff3ff", 16 + 60 * pl.phase, pl.strength * (1 - pl.phase)); else pulse = null; }
    if (hoverId && idIndex.has(hoverId) && !cardRects.some((c) => c.id === hoverId)) {
      const i = idIndex.get(hoverId), s = project(vp, placed[i].pos, W, H), nd = nodes[i];
      if (s.front) { const t = String(nd.title || nd.url || "").slice(0, 44); hctx.font = "600 13px system-ui, sans-serif"; const bw = hctx.measureText(t).width + 18; const x = Math.min(Math.max(s.x + 14, 8), W - bw - 8), y = Math.max(8, s.y - 40);
        hctx.globalAlpha = 0.94; hctx.fillStyle = panel; hctx.strokeStyle = "rgba(127,243,255,0.7)"; hctx.lineWidth = 1; hctx.beginPath(); hctx.roundRect ? hctx.roundRect(x, y, bw, 28, 8) : hctx.rect(x, y, bw, 28); hctx.fill(); hctx.stroke();
        hctx.globalAlpha = 1; hctx.fillStyle = css.getPropertyValue("--ink").trim() || "#f4e8da"; hctx.textBaseline = "middle"; hctx.fillText(t, x + 9, y + 14); }
    }
    // the closest few dates along the ribbon
    let shown = 0, lastDay = "";
    hctx.font = "11px system-ui, sans-serif"; hctx.fillStyle = css.getPropertyValue("--ink").trim() || "#f4e8da"; hctx.globalAlpha = 0.55; hctx.textBaseline = "alphabetic";
    for (let i = 0; i < nodes.length && shown < 6; i += Math.max(1, Math.floor(nodes.length / 24))) {
      const day = new Date(nodes[i].time).toDateString();
      if (day === lastDay) continue; lastDay = day;
      const p = placed[i], s = project(vp, p.pos, W, H);
      if (!s.front || s.x < 30 || s.x > W - 60 || s.y < 30 || s.y > H * 0.62 || Math.abs(i - fi) < 2) continue;
      hctx.fillText(new Date(nodes[i].time).toLocaleDateString([], { month: "short", day: "numeric" }), s.x + 8, s.y + 6); shown++;
    }
    hctx.globalAlpha = 1;
  }

  // ---- loop: runs only while something moves (or lightly while effects animate); never when hidden or not shown
  const idle = () => !flyer.active() && !pulse && isMotionIdle(m) && Math.abs(fu - targetU()) < 1e-3 && dist === distTarget && userYaw === yawT && userPitch === pitchT && ptr.x === ptrTarget.x && ptr.y === ptrTarget.y && pan.every((v, i) => v === panT[i]);
  const targetU = () => uOfProgress(nodes.length > 1 ? m.pos / (nodes.length - 1) : 0.5);
  function schedule() { if (!raf && active && !failed && !document.hidden) { lastT = performance.now(); raf = requestAnimationFrame(frame); } }
  function frame(now) {
    raf = 0;
    const dt = Math.min(0.1, (now - lastT) / 1000); lastT = now;
    if (flyer.active()) flyer.tick(now); else m = stepMotion(m, dt, nodes.length, reduce());
    fu = reduce() ? targetU() : dampTo(fu, targetU(), dt, 9);
    dist = reduce() ? distTarget : dampTo(dist, distTarget * (1 + 0.35 * Math.sin(Math.PI * flight)), dt, 9);
    userYaw = reduce() ? yawT : dampTo(userYaw, yawT, dt, 12); userPitch = reduce() ? pitchT : dampTo(userPitch, pitchT, dt, 12);
    ptr = { x: dampTo(ptr.x, ptrTarget.x, dt), y: dampTo(ptr.y, ptrTarget.y, dt) };
    pan = pan.map((v, i) => (reduce() ? panT[i] : dampTo(v, panT[i], dt, 9)));
    const animating = isEffects() && !reduce();
    if (!idle() || now - lastDraw >= 32 || !animating) {
      try { draw(now); lastDraw = now; } catch (e) { fail(e); return; }
    }
    onTravel(m.pos);
    if (active && !document.hidden && (!idle() || animating || flyer.active() || pulse)) raf = requestAnimationFrame(frame);
  }

  // ---- input
  const rectOf = () => canvas.getBoundingClientRect();
  const pickAt = (cx, cy) => { if (!lastVP || !lastPose) return null; const r = rectOf(); return pickNode(placed, lastVP, lastPose.eye, cx - r.left, cy - r.top, W, H, 16); };
  const goto = (i) => { if (!nodes.length) return; const to = Math.max(0, Math.min(nodes.length - 1, i)); m = reduce() ? { pos: to, vel: 0, snap: null } : easeTo(m, to); linksDirty = true; schedule(); };
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    if (e.ctrlKey) { api.zoomAt(wheelFactor(e.deltaY, e.deltaMode, true), e.clientX, e.clientY); return; } // Ctrl+wheel and trackpad pinch zoom towards the cursor; the plain wheel travels through time
    const amount = wheelAmount(e);
    if (!amount || !nodes.length) return;
    flyer.cancel(); flight = 0;
    m = reduce() ? stepNodes(m, Math.sign(amount), nodes.length) : addVelocity(m, wheelSteps(amount));
    linksDirty = true; schedule();
  }, { passive: false });
  canvas.addEventListener("pointerdown", (e) => {
    canvas.setPointerCapture(e.pointerId);
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.size === 2) { const [a, b] = [...touches.values()]; pinch0 = Math.hypot(a.x - b.x, a.y - b.y); drag = null; return; }
    drag = { x: e.clientX, y: e.clientY, yaw: yawT, pitch: pitchT }; moved = false;
  });
  canvas.addEventListener("pointermove", (e) => {
    if (touches.has(e.pointerId)) touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.size === 2) { const [a, b] = [...touches.values()]; const d = Math.hypot(a.x - b.x, a.y - b.y); if (pinch0 > 0 && d > 0) api.zoomAt(d / pinch0, (a.x + b.x) / 2, (a.y + b.y) / 2); pinch0 = d; return; }
    if (isEffects() && !reduce()) { ptrTarget = scalePointer(normalizePointer(e.clientX, e.clientY, rectOf()), e.pointerType === "touch" ? TOUCH_GAIN : 1); schedule(); }
    if (drag) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!moved && Math.hypot(dx, dy) > 5) moved = true;
      if (moved) { yawT = drag.yaw - dx * 0.006; pitchT = Math.max(-0.9, Math.min(0.9, drag.pitch + dy * 0.005)); schedule(); }
      return;
    }
    const rr = rectOf(), ccx = e.clientX - rr.left, ccy = e.clientY - rr.top;
    const overCard = cardRects.some((c) => ccx >= c.x && ccx <= c.x + c.w && ccy >= c.y && ccy <= c.y + c.h);
    const h = overCard ? null : pickAt(e.clientX, e.clientY), id = h ? h.id : null;
    canvas.style.cursor = id || overCard ? "pointer" : "";
    if (id !== hoverId) { hoverId = id; schedule(); }
  });
  const up = (e) => {
    touches.delete(e.pointerId); pinch0 = 0;
    if (drag && !moved && performance.now() - zoomStamp > 280) {
      const r = rectOf(), cx = e.clientX - r.left, cy = e.clientY - r.top;
      const card = cardRects.find((c) => cx >= c.x && cx <= c.x + c.w && cy >= c.y && cy <= c.y + c.h);
      if (card) { goto(card.i); onSelect(card.id); }
      else { const h = pickAt(e.clientX, e.clientY); if (h) { goto(h.i); onSelect(h.id); } }
    }
    drag = null; setTimeout(() => { moved = false; }, 0);
  };
  canvas.addEventListener("pointerup", up); canvas.addEventListener("pointercancel", up);
  canvas.addEventListener("pointerleave", () => { ptrTarget = { x: 0, y: 0 }; hoverId = null; schedule(); });
  canvas.addEventListener("dblclick", (e) => {
    const r = rectOf(), cx = e.clientX - r.left, cy = e.clientY - r.top;
    const card = cardRects.find((c) => cx >= c.x && cx <= c.x + c.w && cy >= c.y && cy <= c.y + c.h);
    if (card) { onOpen(card.id); return; }
    const h = pickAt(e.clientX, e.clientY);
    if (h) { onOpen(h.id); return; }
    if (distTarget <= DIST_MIN + 0.02) api.resetView(); else api.zoomAt(1.8, e.clientX, e.clientY); // double-click on empty space: zoom into that spot (at the limit: back to the start)
  });
  canvas.addEventListener("keydown", (e) => {
    const n = nodes.length; if (!n) return;
    const cur = m.snap !== null ? m.snap : Math.round(m.pos);
    const map = { ArrowRight: () => goto(cur + 1), ArrowDown: () => goto(cur + 1), ArrowLeft: () => goto(cur - 1), ArrowUp: () => goto(cur - 1), Home: () => goto(0), End: () => goto(n - 1),
      Enter: () => onSelect(nodes[Math.round(m.pos)].id), "+": () => api.zoomBy(1.25), "=": () => api.zoomBy(1.25), "-": () => api.zoomBy(0.8), "0": () => api.resetView() };
    if (map[e.key]) { e.preventDefault(); map[e.key](); }
  });
  canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); fail(new Error("The graphics context was lost")); });
  const ro = new ResizeObserver(() => resize()); ro.observe(canvas);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) schedule(); });
  resize();

  const api = {
    setNodes,
    setActive(on) { active = !!on; if (active) { resize(); linksDirty = true; schedule(); } else if (raf) { cancelAnimationFrame(raf); raf = 0; } },
    travelTo(id) { if (!idIndex.has(id)) return false; goto(idIndex.get(id)); return true; },
    goToIndex(i) { goto(i); },
    getNodes: () => nodes,
    // search-to-node: fly along the ribbon to the page (the camera backs off a little in the middle and ends facing it), then pulse it.
    flyTo(id, ms, onDone = () => {}) {
      if (!idIndex.has(id)) return false;
      const to = idIndex.get(id);
      pulse = { id, start: performance.now() + (ms || 0) };
      yawT = 0; pitchT = 0; panT = [0, 0, 0];
      if (!(ms > 0) || reduce()) { m = { pos: to, vel: 0, snap: null }; flight = 0; linksDirty = true; schedule(); onDone(); return true; }
      flyer.start({ from: m.pos, to, ms, onFrame: (v, t) => { m = { pos: v, vel: 0, snap: null }; flight = t; linksDirty = true; }, onDone: () => { m = { pos: to, vel: 0, snap: null }; flight = 0; linksDirty = true; onDone(); }, onCancel: () => { flight = 0; } }, performance.now());
      schedule();
      return true;
    },
    cancelFlight() { flyer.cancel(); flight = 0; },
    // zoom towards a screen point (client px): the point under the cursor stays under the cursor; eased by the camera damping
    zoomAt(f, cx, cy) {
      const d0 = distTarget, d1 = zoomDist(distTarget, f);
      zoomStamp = performance.now();
      if (d1 === d0) return d1;
      if (lastPose) {
        const r = rectOf();
        const sx = cx - r.left, sy = cy - r.top, shift = showCards() ? 0.34 : 0, fx = isEffects() && !reduce();
        const P = pointUnderCursor(lastPose, (sx / W) * 2 - 1, 1 - (sy / H) * 2, W / H, shift);
        const at = project(lastVP, P, W, H);
        const mk = (dd, pp) => cameraPose({ focusU: fu, dist: dd, userYaw: yawT, userPitch: pitchT, orbit: lastOrbit, lean: fx ? ptr : { x: 0, y: 0 }, pan: pp });
        panT = fadePan(anchorPan({ mkPose: mk, P, at, w: W, h: H, shiftY: shift, dist: d1, pan: panT }), d1); // the point under the cursor stays under the cursor
      }
      distTarget = d1; onZoomChange(zoomPercent(d1)); schedule(); return d1;
    },
    zoomBy(f) { const r = rectOf(); return api.zoomAt(f, r.left + r.width / 2, r.top + r.height / 2); },
    resetView() { distTarget = DIST_DEFAULT; panT = [0, 0, 0]; yawT = 0; pitchT = 0; zoomStamp = performance.now(); onZoomChange(zoomPercent(DIST_DEFAULT)); schedule(); },
    zoomOutAll() { distTarget = DIST_MAX; panT = [0, 0, 0]; onZoomChange(zoomPercent(DIST_MAX)); schedule(); },
    getDistance: () => distTarget,
    getZoomPercent: () => zoomPercent(distTarget),
    redraw() { linksDirty = true; schedule(); },
    count: () => nodes.length,
    getPos: () => m.pos,
    release() { if (raf) { cancelAnimationFrame(raf); raf = 0; } flyer.cancel(); for (const b of thumbs.values()) if (b && b !== "pending" && b.close) b.close(); thumbs.clear(); ro.disconnect(); },
  };
  return api;
}
