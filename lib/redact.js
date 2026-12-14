// Redact obvious sensitive patterns from page text before it is stored and before it is sent to any AI provider.
// Pure. Deliberately conservative: it must not damage normal text (dates, prices, versions, short numbers).
export const MARKS = { email: "[email]", phone: "[number]", card: "[card]", token: "[token]" };

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
// a JWT, or a long opaque run of letters and digits (at least 32 chars, mixing letters and digits) - e.g. API keys, session ids
const JWT = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const LONG_TOKEN = /\b(?=[A-Za-z0-9_-]{32,}\b)(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{32,}\b/g;
// 13-19 digits in groups separated by single spaces or dashes
const CARD = /\b\d(?:[ -]?\d){12,18}\b/g;
// phone-like: optional +, then 10-15 digits with at least one separator (space, dot, dash, brackets) - never a plain digit run
const PHONE = /(?<![\w.])(?:\+\d{1,3}[ .-]?)?(?:\(\d{2,4}\)|\d{2,4})(?:[ .-]\d{2,4}){2,4}(?![\w])/g;

export function luhn(digits) {
  let sum = 0, alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (alt) { d *= 2; if (d > 9) d -= 9; }
    sum += d; alt = !alt;
  }
  return digits.length > 0 && sum % 10 === 0;
}
const digitsOf = (s) => s.replace(/\D/g, "");

export function redactText(input) {
  let s = String(input == null ? "" : input);
  if (!s) return s;
  s = s.replace(EMAIL, MARKS.email);
  s = s.replace(JWT, MARKS.token);
  s = s.replace(CARD, (m) => { const d = digitsOf(m); return d.length >= 13 && d.length <= 19 && luhn(d) && !/^(\d)\1+$/.test(d) ? MARKS.card : m; });
  s = s.replace(PHONE, (m) => {
    const d = digitsOf(m);
    if (d.length < 10 || d.length > 15) return m;
    if (/^\d{4}-\d{2}-\d{2}/.test(m) || /^\d{1,2}[./-]\d{1,2}[./-]\d{2,4}$/.test(m)) return m; // dates
    return MARKS.phone;
  });
  s = s.replace(LONG_TOKEN, MARKS.token);
  return s;
}
