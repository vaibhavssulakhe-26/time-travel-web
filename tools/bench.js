// Node benchmark with 5000 synthetic nodes. Numbers come from Node (V8), NOT from Chrome:
//   node tools/bench.js
import { limitNodes, layoutTree } from "../lib/tree.js";
import { buildFlow, flowGeometry } from "../lib/flow.js";
import { rankHybrid, buildEmbedText } from "../lib/search.js";
import { parseTime } from "../lib/timeparse.js";
import { generateSamples } from "../lib/sample.js";
import { planQueue } from "../lib/indexq.js";
import { buildBackup, parseBackup } from "../lib/backup.js";
import { wordDiff } from "../lib/worddiff.js";

const N = 5000, DIM = 768;
const topics = ["books", "hiking", "bread", "tomatoes", "laptops"];
const nodes = Array.from({ length: N }, (_, i) => ({
  id: "n" + i, time: 1.7e12 + i * 600000, parentId: i === 0 ? null : i % 9 === 0 ? "n" + Math.max(0, i - 4) : "n" + (i - 1),
  title: `Synthetic page ${i} about ${topics[i % 5]}`, url: `https://site${i % 40}.example/p/${i}`, snippet: "some words about things ".repeat(20) + i, hasShot: false, sample: false,
}));
let seed = 1; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const vectors = new Map(nodes.map((n) => [n.id, Float32Array.from({ length: DIM }, rnd)]));
const queryVec = Float32Array.from({ length: DIM }, rnd);

function time(label, fn, runs = 7) {
  fn(); // warm-up
  const t = [];
  for (let i = 0; i < runs; i++) { const a = performance.now(); fn(); t.push(performance.now() - a); }
  t.sort((a, b) => a - b);
  console.log(`${label.padEnd(58)} median ${t[t.length >> 1].toFixed(2)} ms   max ${t[t.length - 1].toFixed(2)} ms`);
}

console.log(`Node ${process.version}, ${N} synthetic nodes, ${DIM}-dim vectors (Node timings, not browser)`);
time("keyword search over 5000 nodes", () => rankHybrid({ nodes, vectors: null, queryVec: null, query: "bread tomatoes", limit: 5 }));
time("hybrid search (cosine, 768-dim) over 5000 nodes", () => rankHybrid({ nodes, vectors, queryVec, query: "bread tomatoes", limit: 5 }));
time("time phrase parse", () => parseTime("the book I looked at two months ago", new Date()));
time("render prep: limitNodes + layoutTree (300 shown)", () => layoutTree(limitNodes(nodes)));
time("render prep: strip data buildFlow + geometry (60 shown)", () => { const s = limitNodes(nodes, 60); flowGeometry(buildFlow(s), s.length); });
time("index plan (which of 5000 need a vector)", () => planQueue({ nodes, have: new Map(), key: "k" }));
time("embed text build x5000", () => nodes.forEach((n) => buildEmbedText(n)));
let json;
time("backup build + stringify (no screenshots)", () => { json = JSON.stringify(buildBackup({ nodes, settings: {} })); }, 3);
time("backup parse + validate", () => parseBackup(json), 3);
time("word diff of two 100-word snippets", () => wordDiff("a b c d e ".repeat(20), "a b x d e ".repeat(20)));
time("sample data generation", () => generateSamples(Date.now()));
console.log(`backup size without screenshots: ${(json.length / 1048576).toFixed(2)} MB`);
