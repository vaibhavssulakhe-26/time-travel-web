// Placeholder tile for a page without a screenshot: first letter of the site, host name, two hues.
export function tileSpec(url) {
  let host = "";
  try { host = new URL(url).hostname.replace(/^www\./, ""); } catch { host = ""; }
  const m = host.match(/[a-z0-9]/i);
  const letter = m ? m[0].toUpperCase() : "#";
  let h = 7;
  for (let i = 0; i < host.length; i++) h = (h * 31 + host.charCodeAt(i)) >>> 0;
  const hue1 = h % 360;
  return { letter, host: host || "page", hue1, hue2: (hue1 + 48) % 360 };
}
