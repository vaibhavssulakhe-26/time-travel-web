// Compact year/month overview of the WHOLE history (all years). DOM only; the maths is in lib/span.js.
// Clicking a year or month asks the dashboard to bring that time into view; "All time" returns to the newest pages.
import { yearMonthOverview, jumpTimeForYear, jumpTimeForMonth, tickHeight, monthName, spanText } from "./lib/span.js";

export function initOverview({ onJump }) {
  const nav = document.getElementById("yearOverview");
  if (!nav) return { update() {} };
  return {
    update(nodes, anchor) {
      const ov = yearMonthOverview(nodes);
      nav.textContent = "";
      const all = document.createElement("button");
      all.type = "button"; all.className = "ovAll"; all.textContent = "All time";
      all.title = spanText(nodes);
      all.setAttribute("aria-label", spanText(nodes) + ". Show the newest pages");
      all.setAttribute("aria-pressed", String(anchor === null));
      all.addEventListener("click", () => onJump(null));
      nav.append(all);
      const max = Math.max(1, ...ov.flatMap((y) => y.months.map((m) => m.count)));
      for (const Y of [...ov].reverse()) { // oldest year first, left to right
        const band = document.createElement("div");
        band.className = "ovYear";
        const yb = document.createElement("button");
        yb.type = "button"; yb.className = "ovYearBtn"; yb.textContent = String(Y.year);
        yb.setAttribute("aria-label", `${Y.year}, ${Y.count} page${Y.count === 1 ? "" : "s"}. Jump to the newest page of that year`);
        yb.addEventListener("click", () => onJump(jumpTimeForYear(ov, Y.year)));
        const ticks = document.createElement("div");
        ticks.className = "ovTicks";
        for (const M of Y.months) {
          const t = document.createElement("button");
          t.type = "button"; t.className = "ovTick" + (M.count ? "" : " empty");
          t.style.height = `${tickHeight(M.count, max)}px`;
          t.disabled = !M.count;
          t.setAttribute("aria-label", `${monthName(Y.year, M.month)}, ${M.count} page${M.count === 1 ? "" : "s"}`);
          t.title = `${monthName(Y.year, M.month)}: ${M.count}`;
          if (M.count) t.addEventListener("click", () => onJump(jumpTimeForMonth(ov, Y.year, M.month)));
          ticks.append(t);
        }
        band.append(yb, ticks);
        nav.append(band);
      }
    },
  };
}
