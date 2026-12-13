// Pure hover logic for the Strip: which thing is under the pointer, and where its preview goes.
const inRect = (x, y, r) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;

// cards: [{id,x,y,w,h}] front first; dots: [{id,x,y,r}]. Cards win; otherwise the nearest dot
// whose radius contains the point. Returns { kind, id, rect } (rect in the same coordinates).
export function hoverTarget(x, y, cards, dots) {
  for (const c of cards) if (inRect(x, y, c)) return { kind: "card", id: c.id, rect: { x: c.x, y: c.y, w: c.w, h: c.h } };
  let best = null, bd = Infinity;
  for (const d of dots) { const d2 = (x - d.x) ** 2 + (y - d.y) ** 2; if (d2 <= d.r * d.r && d2 < bd) { best = d; bd = d2; } }
  return best ? { kind: "dot", id: best.id, rect: { x: best.x - best.r, y: best.y - best.r, w: 2 * best.r, h: 2 * best.r } } : null;
}

// Where the preview (w x h) goes for a target rect inside a W x H area: below it if it fits,
// else above, else beside; always fully inside the area.
export function previewPlacement(rect, W, H, { w = 320, h = 150, gap = 10, margin = 8 } = {}) {
  const pw = Math.min(w, Math.max(0, W - 2 * margin)), ph = Math.min(h, Math.max(0, H - 2 * margin));
  const cx = rect.x + rect.w / 2;
  const x = Math.min(Math.max(cx - pw / 2, margin), Math.max(margin, W - margin - pw));
  const below = rect.y + rect.h + gap, above = rect.y - gap - ph;
  let y, placement;
  if (below + ph <= H - margin) { y = below; placement = "below"; }
  else if (above >= margin) { y = above; placement = "above"; }
  else { // no room above or below: put it beside the target
    placement = "side";
    const rightX = rect.x + rect.w + gap, leftX = rect.x - gap - pw;
    const sx = rightX + pw <= W - margin ? rightX : Math.max(margin, leftX);
    return { x: sx, y: Math.min(Math.max(rect.y, margin), Math.max(margin, H - margin - ph)), w: pw, h: ph, placement };
  }
  return { x, y, w: pw, h: ph, placement };
}
