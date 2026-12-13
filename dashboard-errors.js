// Global error handling for the dashboard: never fail silently. Shows a toast and
// writes a redacted line to the diagnostics log. Import this module first.
import { logEvent, errText } from "./lib/diaglog.js";

let toastTimer = null;
export function toast(text, ms = 6000) {
  const t = document.getElementById("toast");
  if (!t) return;
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}

export function reportError(kind, e) {
  const msg = errText(e);
  logEvent(kind, msg);
  toast("Something went wrong: " + msg.slice(0, 120) + " (details in Settings > Diagnostics)");
}

let last = "";
function once(kind, e) {
  const k = kind + errText(e);
  if (k === last) return; // do not spam the same error
  last = k;
  setTimeout(() => { last = ""; }, 2000);
  reportError(kind, e);
}
window.addEventListener("error", (ev) => once("error", ev.error || ev.message));
window.addEventListener("unhandledrejection", (ev) => once("rejection", ev.reason));
