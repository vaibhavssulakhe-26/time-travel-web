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

// Pages that must never be recorded whatever the user settings are: browser
// internals, extension pages, devtools, the extension stores, local files.
const RESTRICTED_SCHEMES = ["chrome:", "chrome-extension:", "chrome-untrusted:", "chrome-search:", "about:", "devtools:", "edge:", "view-source:", "file:", "data:", "blob:", "javascript:", "ftp:", "moz-extension:"];
const RESTRICTED_HOSTS = [/(^|\.)chromewebstore\.google\.com$/, /(^|\.)microsoftedge\.microsoft\.com$/, /(^|\.)addons\.mozilla\.org$/];

export function isRestrictedUrl(url) {
  let u;
  try { u = new URL(url); } catch { return true; }
  if (RESTRICTED_SCHEMES.includes(u.protocol)) return true;
  if (u.protocol !== "http:" && u.protocol !== "https:") return true;
  const host = u.hostname.toLowerCase();
  if (RESTRICTED_HOSTS.some((re) => re.test(host))) return true;
  if (host === "chrome.google.com" && u.pathname.toLowerCase().startsWith("/webstore")) return true;
  return false;
}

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

// One user entry against a URL. Forms (case-insensitive, scheme and "www." ignored):
//   example.com            the domain and every subdomain
//   *.example.com          same
//   example.com/private    that domain, path prefix /private
//   /private               that path prefix on any domain
//   word                   (no dot, no slash) keyword anywhere in host+path
export function matchesUserEntry(raw, host, path) {
  let e = String(raw).trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/^\*\./, "");
  if (!e) return false;
  const h0 = host.replace(/^www\./, "");
  const slash = e.indexOf("/");
  if (slash !== -1) {
    const h = e.slice(0, slash).replace(/^\*\./, "");
    const p = e.slice(slash);
    const hostOk = !h || h0 === h || h0.endsWith("." + h);
    return hostOk && path.startsWith(p);
  }
  if (e.includes(".")) return h0 === e || h0.endsWith("." + e);
  return (h0 + path).includes(e);
}

// userList: array of entries (see matchesUserEntry).
export function isExcluded(url, userList = []) {
  if (isRestrictedUrl(url)) return true;
  const u = new URL(url);
  const host = u.hostname.toLowerCase();
  const pathq = (u.pathname + u.search).toLowerCase();
  if (DEFAULT_HOST_PATTERNS.some((re) => re.test(host))) return true;
  if (DEFAULT_PATH_PATTERNS.some((re) => re.test(pathq))) return true;
  return userList.some((raw) => matchesUserEntry(raw, host, pathq));
}
