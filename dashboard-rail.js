// Left month rail: months that contain pages (newest on top), a diamond on the focused page's
// month, click a month to jump there. DOM only; the maths is in lib/months.js.
import { groupMonths, monthOfIndex, jumpIndexForMonth, railPositions } from "./lib/months.js";

export function initRail({ goToIndex }) {
  const nav = document.getElementById("monthRail");
  let months = [];
  let focus = -1;
  let items = [];

  function layout() {
    nav.textContent = "";
    items = [];
    if (!months.length) return;
    const { y, labelled } = railPositions(months, nav.clientHeight || 300);
    months.forEach((m, i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "railItem" + (labelled[i] ? "" : " tick");
      b.style.top = `${y[i]}px`;
      b.dataset.key = m.key;
      b.setAttribute("aria-label", `${new Date(m.year, m.month, 1).toLocaleDateString([], { month: "long", year: "numeric" })}, ${m.count} page${m.count === 1 ? "" : "s"}`);
      const t = document.createElement("span");
      t.className = "railLabel";
      t.textContent = labelled[i] ? m.label : "";
      b.append(t);
      b.addEventListener("click", () => goToIndex(jumpIndexForMonth(m), false)); // far months use the jump effect
      nav.append(b);
      items.push(b);
    });
    mark();
  }
  function mark() {
    const cur = monthOfIndex(months, focus);
    items.forEach((b, i) => { const on = !!cur && months[i].key === cur.key; b.classList.toggle("active", on); if (on) b.setAttribute("aria-current", "true"); else b.removeAttribute("aria-current"); });
  }
  if (typeof ResizeObserver !== "undefined") new ResizeObserver(() => layout()).observe(nav);

  return {
    setNodes(list) { months = groupMonths(list); layout(); },
    setFocus(i) { const n = Math.round(i); if (n !== focus) { focus = n; mark(); } },
  };
}
