// Rule-based time phrase parser (no AI). Local time.
// parseTime("book two months ago", now) -> { range: {start,end}|null, label, rest }
const DAY = 86400000;
const WORDS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const MON_RE = "(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec)";

const sod = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
const eod = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999).getTime();
const monthStart = (y, m) => new Date(y, m, 1).getTime();
const monthEnd = (y, m) => new Date(y, m + 1, 0, 23, 59, 59, 999).getTime();
const fmt = (t) => new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
const label = (name, r) => `${name} (${fmt(r.start)} – ${fmt(r.end)})`;

function monthIndex(s) {
  const k = s.slice(0, 3);
  return MONTHS.findIndex((m) => m.startsWith(k));
}

function strip(text, m) {
  return (text.slice(0, m.index) + " " + text.slice(m.index + m[0].length)).replace(/\s+/g, " ").trim();
}

export function parseTime(text, now = new Date()) {
  const src = String(text || "");
  const low = src.toLowerCase();
  const nowD = new Date(now);
  let m;
  let range = null;
  let name = null;

  if ((m = low.match(/\bthis\s+morning\b/))) {
    range = { start: sod(nowD), end: new Date(nowD.getFullYear(), nowD.getMonth(), nowD.getDate(), 12).getTime() - 1 };
    name = "this morning";
  } else if ((m = low.match(/\byesterday\b/))) {
    const y = new Date(nowD.getTime() - DAY);
    range = { start: sod(y), end: eod(y) };
    name = "yesterday";
  } else if ((m = low.match(/\btoday\b/))) {
    range = { start: sod(nowD), end: eod(nowD) };
    name = "today";
  } else if ((m = low.match(/\b(\d{1,3}|a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+(day|week|month|year)s?\s+ago\b/))) {
    const n = /^\d/.test(m[1]) ? parseInt(m[1], 10) : WORDS[m[1]];
    const unit = m[2];
    if (unit === "day") {
      const d = new Date(nowD.getTime() - n * DAY);
      range = { start: sod(new Date(d.getTime() - DAY)), end: eod(new Date(d.getTime() + DAY)) }; // that day +-1
    } else if (unit === "week") {
      const c = nowD.getTime() - n * 7 * DAY; // 7-day window around it
      range = { start: c - 3.5 * DAY, end: c + 3.5 * DAY };
    } else if (unit === "month") {
      const t = new Date(nowD.getFullYear(), nowD.getMonth() - n, 1); // that calendar month, +-7 days
      range = { start: monthStart(t.getFullYear(), t.getMonth()) - 7 * DAY, end: monthEnd(t.getFullYear(), t.getMonth()) + 7 * DAY };
    } else {
      const y = nowD.getFullYear() - n;
      range = { start: monthStart(y, 0), end: monthEnd(y, 11) };
    }
    name = `${n} ${unit}${n === 1 ? "" : "s"} ago`;
  } else if ((m = low.match(/\blast\s+(week|month|year)\b/))) {
    if (m[1] === "week") {
      const dow = (nowD.getDay() + 6) % 7; // Monday = 0
      const thisMon = sod(nowD) - dow * DAY;
      range = { start: thisMon - 7 * DAY, end: thisMon - 1 };
    } else if (m[1] === "month") {
      const t = new Date(nowD.getFullYear(), nowD.getMonth() - 1, 1);
      range = { start: monthStart(t.getFullYear(), t.getMonth()), end: monthEnd(t.getFullYear(), t.getMonth()) };
    } else {
      const y = nowD.getFullYear() - 1;
      range = { start: monthStart(y, 0), end: monthEnd(y, 11) };
    }
    name = `last ${m[1]}`;
  } else if ((m = low.match(new RegExp(`\\bin\\s+${MON_RE}(?:\\s+(\\d{4}))?\\b`)))) {
    const mi = monthIndex(m[1]);
    let y = m[2] ? parseInt(m[2], 10) : nowD.getFullYear();
    if (!m[2] && mi > nowD.getMonth()) y -= 1; // a future month means last year's
    range = { start: monthStart(y, mi), end: monthEnd(y, mi) };
    name = `in ${MONTHS[mi]} ${y}`;
  }

  if (!range) return { range: null, label: null, rest: src.replace(/\s+/g, " ").trim() };
  return { range, label: label(name, range), rest: strip(src, m) };
}
