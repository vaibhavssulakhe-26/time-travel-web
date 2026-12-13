// Simple word diff (longest common subsequence on words, case-insensitive,
// punctuation ignored for matching). Returns display segments for each side:
// [{ text, changed }]. Words that appear in only one side have changed=true.
const MAX_WORDS = 300;

function words(s) {
  return String(s || "").split(/\s+/).filter(Boolean).slice(0, MAX_WORDS);
}
const norm = (w) => w.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");

function group(list, flags) {
  const out = [];
  list.forEach((w, i) => {
    const last = out[out.length - 1];
    if (last && last.changed === flags[i]) last.text += " " + w;
    else out.push({ text: w, changed: flags[i] });
  });
  return out;
}

export function wordDiff(a, b) {
  const A = words(a), B = words(b);
  const na = A.map(norm), nb = B.map(norm);
  const n = A.length, m = B.length;
  // LCS table
  const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
    L[i][j] = na[i] && na[i] === nb[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  }
  const fa = new Array(n).fill(true), fb = new Array(m).fill(true);
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (na[i] && na[i] === nb[j]) { fa[i] = false; fb[j] = false; i++; j++; }
    else if (L[i + 1][j] >= L[i][j + 1]) i++;
    else j++;
  }
  const changedA = fa.filter(Boolean).length, changedB = fb.filter(Boolean).length;
  return { a: group(A, fa), b: group(B, fb), changedA, changedB, wordsA: n, wordsB: m };
}
