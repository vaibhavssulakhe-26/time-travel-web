// Pure functions: decide whether a URL must never be recorded.

// Built-in exclusions: banking, email, health, password/login pages.
// Matched against the lowercase hostname.
export const DEFAULT_HOST_PATTERNS = [
  // email
  /(^|\.)mail\.google\.com$/, /(^|\.)outlook\.(live|office|office365)\.com$/,
  /(^|\.)mail\.yahoo\.com$/, /(^|\.)(proton\.me|protonmail\.com)$/,
  /(^|\.)icloud\.com$/, /(^|\.)mail\./, /(^|\.)webmail\./,
  // banking / payments
  /bank/, /(^|\.)paypal\./, /(^|\.)(chase|wellsfargo|citi|hsbc|capitalone|americanexpress|schwab|fidelity|vanguard|venmo|wise)\.com$/,
  // health
  /health/, /medical/, /patient/, /mychart/, /(^|\.)(webmd|mayoclinic)\./,
  // passwords / identity
  /(^|\.)(1password|lastpass|bitwarden|dashlane|keepersecurity)\./,
  /(^|\.)accounts\.google\.com$/, /(^|\.)login\./, /(^|\.)signin\./, /(^|\.)auth\./,
];

// Matched against lowercase path + query.
export const DEFAULT_PATH_PATTERNS = [
  /(^|[\/_.-])(login|log-in|signin|sign-in|password|passwd|forgot|2fa|mfa|oauth|checkout)([\/_.?=&-]|$)/,
];

export function isRecordableScheme(url) {
  try {
    const p = new URL(url).protocol;
    return p === "http:" || p === "https:";
  } catch {
    return false;
  }
}

export function normalizeUserEntries(text) {
  return String(text || "")
    .split(/\r?\n/)
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s && !s.startsWith("#"));
}

// userList: array of lowercase substrings, matched against host+path of the URL
// (scheme and "www." ignored), e.g. "example.com" or "example.com/private".
export function isExcluded(url, userList = []) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return true; // unparsable: skip
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return true;
  const host = u.hostname.toLowerCase();
  const pathq = (u.pathname + u.search).toLowerCase();
  if (DEFAULT_HOST_PATTERNS.some((re) => re.test(host))) return true;
  if (DEFAULT_PATH_PATTERNS.some((re) => re.test(pathq))) return true;
  const hay = (host.replace(/^www\./, "") + pathq).toLowerCase();
  for (const raw of userList) {
    const e = String(raw).trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "");
    if (e && hay.includes(e)) return true;
  }
  return false;
}
