// Compare panel UI. Pure logic lives in lib/compare.js.
import { wordDiff } from "./lib/worddiff.js";
import { branchPaths, timeGap, sameDomain, domainOf, compareKeywords, pathEdges } from "./lib/compare.js";

const $ = (id) => document.getElementById(id);
const MAX_CHAIN = 7;

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

export function initCompare({ getById, getShot, openUrl, onChange = () => {}, onOpen = () => {}, onAiCompare = () => {} }) {
  let pinned = null;
  let open = null; // { a, b }
  let urls = [];
  let token = 0;
  let lastFocus = null;
  const label = (n) => (n && (n.title || n.url)) || "(unknown page)";

  function revoke() { for (const u of urls) URL.revokeObjectURL(u); urls = []; }

  function updatePin() {
    const n = pinned && getById().get(pinned);
    if (pinned && !n) pinned = null;
    $("pinChip").hidden = !pinned;
    $("pinTitle").textContent = pinned ? label(n) : "";
    $("pinTitle").title = pinned ? label(n) : "";
    for (const c of document.querySelectorAll(".pinned")) c.classList.remove("pinned");
    if (pinned) document.querySelectorAll(`[data-id="${CSS.escape(pinned)}"]`).forEach((c) => c.matches(".card, li") && c.classList.add("pinned"));
    const hint = $("compareHint");
    hint.hidden = !pinned;
    hint.textContent = pinned ? "Pick a second card (click, or Ctrl/Shift-click) to compare with A." : "";
    $("compareBtn").textContent = pinned ? "Compare: pick page B…" : "Compare";
    onChange();
  }

  function clearHighlight() {
    for (const c of document.querySelectorAll(".cmp-a, .cmp-b, .cmp-path, .cmp-dim, .cmp-hot")) {
      c.classList.remove("cmp-a", "cmp-b", "cmp-path", "cmp-dim", "cmp-hot");
    }
    onChange();
  }
  // Highlight both paths on the tree; safe to call after every re-render.
  function highlight() {
    clearHighlight();
    if (!open) return;
    const { pathA, pathB } = branchPaths(open.a, open.b, getById());
    const nodes = new Set([...pathA, ...pathB, open.a, open.b]);
    const edges = new Set([...pathEdges(pathA), ...pathEdges(pathB)]);
    for (const c of document.querySelectorAll(".card")) {
      const id = c.dataset.id;
      if (nodes.has(id)) c.classList.add("cmp-path");
      else c.classList.add("cmp-dim");
      if (id === open.a) c.classList.add("cmp-a");
      if (id === open.b) c.classList.add("cmp-b");
    }
    for (const e of document.querySelectorAll(".edge")) {
      e.classList.add(edges.has(`${e.dataset.from}>${e.dataset.to}`) ? "cmp-hot" : "cmp-dim");
    }
  }

  function column(root, side, n, myToken, segs) {
    root.textContent = "";
    root.className = "cmpcol " + side;
    const head = el("div", "side", side === "a" ? "A" : "B");
    if (n && (n.sample || n.imported)) {
      const b = el("span", "badge" + (n.sample ? " sample" : ""), n.sample ? "SAMPLE" : "IMPORTED");
      head.append(b);
    }
    root.append(head);
    const holder = el("div");
    holder.append(el("div", "noshot", n && n.hasShot ? "Loading screenshot…" : "No screenshot"));
    root.append(holder);
    if (n && n.hasShot) {
      getShot(n.id).then((blob) => {
        if (myToken !== token || !open || !blob) { if (myToken === token && blob === undefined) holder.firstChild.textContent = "No screenshot"; return; }
        const u = URL.createObjectURL(blob);
        urls.push(u);
        const img = el("img", "shot");
        img.alt = "Screenshot of " + label(n);
        img.src = u;
        holder.textContent = "";
        holder.append(img);
      }).catch(() => { holder.firstChild && (holder.firstChild.textContent = "Screenshot unavailable"); });
    }
    root.append(
      el("h3", null, label(n)),
      el("div", "u", n ? n.url : ""),
      el("div", "t", n ? new Date(n.time).toLocaleString() : ""),
    );
    const sn = el("p", "sn");
    if (segs && segs.length) {
      segs.forEach((g, i) => {
        if (i) sn.append(" ");
        sn.append(g.changed ? el("mark", "dif", g.text) : document.createTextNode(g.text));
      });
    } else sn.textContent = "(no text captured)";
    root.append(sn);
  }

  function chips(list, cls) {
    const wrap = el("span", "chain");
    if (!list.length) wrap.append(el("span", "hint", "none"));
    for (const w of list) wrap.append(el("span", "chip " + cls, w));
    return wrap;
  }
  function chain(path, byId, lca) {
    const wrap = el("span", "chain");
    let items = path;
    if (items.length > MAX_CHAIN) items = [...path.slice(0, 2), null, ...path.slice(-(MAX_CHAIN - 3))];
    items.forEach((id, i) => {
      if (i) wrap.append(el("span", "arrow", "→"));
      if (id === null) { wrap.append(el("span", "chip", `… ${path.length - (MAX_CHAIN - 1)} more …`)); return; }
      const c = el("span", "chip" + (id === lca ? " lca" : ""), label(byId.get(id)));
      c.title = label(byId.get(id));
      wrap.append(c);
    });
    return wrap;
  }
  function row(lbl, content) {
    const r = el("div", "row");
    r.append(el("span", "lbl", lbl), content);
    return r;
  }

  function render() {
    const byId = getById();
    const a = byId.get(open.a), b = byId.get(open.b);
    token++;
    revoke();
    const diff = wordDiff(a && a.snippet, b && b.snippet);
    column($("cmpA"), "a", a, token, diff.a);
    column($("cmpB"), "b", b, token, diff.b);
    const mid = $("cmpMid");
    mid.textContent = "";
    const gap = timeGap(a && a.time, b && b.time);
    mid.append(row("Time gap", el("span", null, gap.order === "same" ? "Visited at the same time" : `B was visited ${gap.text} ${gap.order} A`)));
    const same = a && b && sameDomain(a.url, b.url);
    mid.append(row("Domain", el("span", null, same ? `Same domain (${domainOf(a.url)})` : `Different domains (${domainOf(a && a.url) || "?"} vs ${domainOf(b && b.url) || "?"})`)));
    const k = compareKeywords(a, b);
    mid.append(row("Shared words", chips(k.shared, "shared")));
    mid.append(row("Only in A", chips(k.onlyA, "ka")));
    mid.append(row("Only in B", chips(k.onlyB, "kb")));
    const p = branchPaths(open.a, open.b, byId);
    if (p.lca === null) {
      mid.append(row("Branch path", el("span", null, "different branches")));
    } else {
      const lcaN = byId.get(p.lca);
      mid.append(row("Common ancestor", el("span", null, p.lca === open.a || p.lca === open.b ? `${label(lcaN)} (one page is the ancestor of the other)` : label(lcaN))));
      mid.append(row("Path to A", chain(p.pathA, byId, p.lca)));
      mid.append(row("Path to B", chain(p.pathB, byId, p.lca)));
    }
    highlight();
  }

  function openCompare(a, b) {
    if (!open) lastFocus = document.activeElement;
    open = { a, b };
    pinned = null;
    updatePin();
    $("cmpAi").hidden = true;
    $("cmpAi").textContent = "";
    try { onOpen(a, b); } catch {}
    $("compare").hidden = false;
    render();
    if (!lastFocus || !lastFocus.isConnected) lastFocus = null;
    $("cmpClose").focus();
  }
  function close() {
    if (!open) return;
    open = null;
    token++;
    revoke();
    $("cmpA").textContent = "";
    $("cmpB").textContent = "";
    $("compare").hidden = true;
    clearHighlight();
    if (lastFocus && lastFocus.isConnected) lastFocus.focus();
    lastFocus = null;
  }

  $("pinClear").addEventListener("click", () => { pinned = null; updatePin(); });
  $("cmpClose").addEventListener("click", close);
  $("cmpSwap").addEventListener("click", () => { if (open) { open = { a: open.b, b: open.a }; render(); } });
  $("cmpAiBtn").addEventListener("click", () => { if (open) onAiCompare(open.a, open.b, $("cmpAi")); });
  $("cmpOpen").addEventListener("click", () => {
    if (!open) return;
    const byId = getById();
    for (const id of [open.a, open.b]) { const n = byId.get(id); if (n) openUrl(n.url); }
  });
  document.addEventListener("keydown", (e) => {
    if (!open) return;
    if (e.key === "Escape") { e.preventDefault(); close(); return; }
    if (e.key === "Tab") { // keep focus inside the sheet while it is open
      const f = [...$("compare").querySelectorAll("button:not([disabled])")];
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (!$("compare").contains(document.activeElement)) { e.preventDefault(); first.focus(); }
      else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  });

  return {
    // Compare button in the detail panel.
    onButton(selectedId) {
      if (!selectedId) return;
      if (!pinned) { pinned = selectedId; updatePin(); return; }
      if (selectedId !== pinned) openCompare(pinned, selectedId);
    },
    // Called for every card/list click. Returns true if the click was consumed.
    onPick(id) {
      if (!pinned || id === pinned) return false;
      if (!getById().has(id)) return false;
      openCompare(pinned, id);
      return true;
    },
    isPinned: () => pinned,
    pair: () => (open ? { a: open.a, b: open.b } : null),
    isOpen: () => !!open,
    refresh() { updatePin(); if (open) { const m = getById(); if (!m.has(open.a) || !m.has(open.b)) close(); else highlight(); } },
  };
}
