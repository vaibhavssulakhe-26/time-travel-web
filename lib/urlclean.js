// URL hygiene before a page address is stored or uploaded. Pure. The lists below are the whole policy.
//  1. Tracking parameters are removed (they identify a campaign or a person, not a page).
//  2. Credentials in the address (user:password@host) are removed.
//  3. A fragment that carries a token (OAuth-style "#access_token=...") is removed; ordinary fragments (#section) stay.
// Everything else (path, other parameters) is kept: it is what makes two pages different.
export const TRACKING_PARAMS = [
  "fbclid", "gclid", "gclsrc", "dclid", "msclkid", "yclid", "twclid", "ttclid", "li_fat_id", "igshid", "mc_eid", "mc_cid",
  "_hsenc", "_hsmi", "hsctatracking", "mkt_tok", "vero_id", "oly_enc_id", "oly_anon_id", "wickedid", "ref_src", "ref_url", "s_cid", "_ga", "_gl", "spm",
];
export const TRACKING_PREFIXES = ["utm_", "pk_", "piwik_", "matomo_", "mtm_", "stm_", "ga_"];
export const TOKEN_FRAGMENT_KEYS = ["access_token", "id_token", "refresh_token", "token", "code", "state", "session", "sessionid", "session_id", "auth", "key", "api_key", "apikey", "password", "secret", "sig", "signature", "jwt"];

const isTracking = (name) => { const k = name.toLowerCase(); return TRACKING_PARAMS.includes(k) || TRACKING_PREFIXES.some((p) => k.startsWith(p)); };

// Does a fragment look like it holds a secret? key=value pairs with a sensitive key, or one long opaque string.
export function fragmentHoldsToken(frag) {
  const f = String(frag || "").replace(/^#/, "");
  if (!f) return false;
  if (f.includes("=")) {
    return f.split("&").some((pair) => { const k = pair.split("=")[0].toLowerCase(); return TOKEN_FRAGMENT_KEYS.includes(k) || /token|secret|password|passwd|session|signature/.test(k); });
  }
  return /^[A-Za-z0-9._~+/=-]{32,}$/.test(f) && /\d/.test(f) && /[A-Za-z]/.test(f); // one long opaque string
}

// Returns the cleaned address. An unparsable value is returned unchanged (the caller already validated it as http/https).
export function cleanUrl(input) {
  let u;
  try { u = new URL(input); } catch { return input; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return input;
  u.username = ""; u.password = "";
  const drop = [];
  for (const k of u.searchParams.keys()) if (isTracking(k)) drop.push(k);
  for (const k of new Set(drop)) u.searchParams.delete(k);
  if (fragmentHoldsToken(u.hash)) u.hash = "";
  let out = u.toString();
  if (!input.includes("?") && out.endsWith("?")) out = out.slice(0, -1);
  return out;
}
