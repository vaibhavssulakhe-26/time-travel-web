// Placeholder tile for a page without a screenshot: first letter of the site, host name, two hues.
export function tileSpec(url) {
  if (String(url || "").startsWith("hidden://")) return { letter: "?", host: "hidden", hue1: 260, hue2: 308 }; // "Hide my data": nothing from the address
  let host = "";
  try { host = new URL(url).hostname.replace(/^www\./, ""); } catch { host = ""; }
  const m = host.match(/[a-z0-9]/i);
  const letter = m ? m[0].toUpperCase() : "#";
  let h = 7;
  for (let i = 0; i < host.length; i++) h = (h * 31 + host.charCodeAt(i)) >>> 0;
  const hue1 = h % 360;
  return { letter, host: host || "page", hue1, hue2: (hue1 + 48) % 360 };
}

// CSS gradient for a tile (same hues as the Strip tile).
export const tileGradient = (t) => `linear-gradient(135deg, hsl(${t.hue1} 55% 34%), hsl(${t.hue2} 60% 18%))`;
