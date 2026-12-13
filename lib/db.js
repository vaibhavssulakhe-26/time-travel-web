// IndexedDB node store. Stores: "nodes" (metadata) and "shots" (JPEG blobs).
import { vectorsForKey } from "./search.js";
import { pickShotsToPrune, SHOT_CAP_BYTES } from "./storage.js";

const DB_NAME = "ttw";
const DB_VERSION = 2;

let dbPromise = null;

export function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (ev) => {
      const db = req.result;
      const old = ev.oldVersion; // safe upgrade: existing stores and rows are kept
      if (old < 1) {
        const nodes = db.createObjectStore("nodes", { keyPath: "id" });
        nodes.createIndex("time", "time");
        nodes.createIndex("url", "url");
        const shots = db.createObjectStore("shots", { keyPath: "nodeId" });
        shots.createIndex("time", "time");
      }
      if (old < 2) db.createObjectStore("embeddings", { keyPath: "nodeId" });
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => { db.close(); dbPromise = null; };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error);
    };
  });
  return dbPromise;
}

function done(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

function reqP(r) {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

export async function addNode(node, shotBlob) {
  const db = await openDb();
  const tx = db.transaction(["nodes", "shots"], "readwrite");
  tx.objectStore("nodes").put(node);
  if (shotBlob) tx.objectStore("shots").put({ nodeId: node.id, time: node.time, blob: shotBlob });
  await done(tx);
}

export async function getNode(id) {
  const db = await openDb();
  return reqP(db.transaction("nodes").objectStore("nodes").get(id));
}

// Patch fields on an existing node (never creates one). Returns false if gone.
export async function updateNodeFields(id, patch) {
  const db = await openDb();
  const tx = db.transaction("nodes", "readwrite");
  const st = tx.objectStore("nodes");
  const g = st.get(id);
  let found = false;
  g.onsuccess = () => { if (g.result) { found = true; st.put({ ...g.result, ...patch }); } };
  await done(tx);
  return found;
}

// Attach a late screenshot to an existing node (never creates a node).
// With blob=null only the status is updated. Returns false if node is gone.
export async function attachShot(nodeId, blob, status) {
  const db = await openDb();
  const tx = db.transaction(["nodes", "shots"], "readwrite");
  const nodes = tx.objectStore("nodes");
  const g = nodes.get(nodeId);
  let found = false;
  g.onsuccess = () => {
    const n = g.result;
    if (!n) return;
    found = true;
    n.shotStatus = status;
    if (blob) {
      n.hasShot = true;
      tx.objectStore("shots").put({ nodeId, time: Date.now(), blob });
    }
    nodes.put(n);
  };
  await done(tx);
  return found;
}

// Screenshot storage: sizes of all shots (blob handles only, no image decoding).
export async function shotStats() {
  const db = await openDb();
  const tx = db.transaction("shots");
  const list = [];
  await new Promise((resolve, reject) => {
    const cur = tx.objectStore("shots").openCursor();
    cur.onsuccess = () => {
      const c = cur.result;
      if (!c) return resolve();
      list.push({ nodeId: c.value.nodeId, time: c.value.time, size: c.value.blob ? c.value.blob.size : 0 });
      c.continue();
    };
    cur.onerror = () => reject(cur.error);
  });
  return list;
}

// Drop the oldest screenshots until the total is under the cap (default 300 MB).
// Nodes are never deleted; they are flagged hasShot=false. Returns the number pruned.
export async function pruneShots(cap = SHOT_CAP_BYTES) {
  const drop = pickShotsToPrune(await shotStats(), cap);
  if (!drop.length) return 0;
  const db = await openDb();
  const tx = db.transaction(["nodes", "shots"], "readwrite");
  const nodes = tx.objectStore("nodes");
  for (const id of drop) {
    tx.objectStore("shots").delete(id);
    const g = nodes.get(id);
    g.onsuccess = () => { if (g.result) { g.result.hasShot = false; nodes.put(g.result); } };
  }
  await done(tx);
  return drop.length;
}

// Backup helpers.
export async function getAllShotRecords() {
  const db = await openDb();
  return reqP(db.transaction("shots").objectStore("shots").getAll());
}
export async function putShotsBulk(items) { // [{ nodeId, time, blob }]
  if (!items.length) return 0;
  const db = await openDb();
  const tx = db.transaction("shots", "readwrite");
  for (const it of items) tx.objectStore("shots").put(it);
  await done(tx);
  return items.length;
}

export async function getAllNodes() {
  const db = await openDb();
  const all = await reqP(db.transaction("nodes").objectStore("nodes").getAll());
  return all.sort((a, b) => a.time - b.time);
}

export async function getShot(nodeId) {
  const db = await openDb();
  const r = await reqP(db.transaction("shots").objectStore("shots").get(nodeId));
  return r ? r.blob : null;
}

// ---- bulk add (imports, samples)
export async function addNodesBulk(nodes) {
  if (!nodes.length) return 0;
  const db = await openDb();
  const tx = db.transaction("nodes", "readwrite");
  const st = tx.objectStore("nodes");
  for (const n of nodes) st.put(n);
  await done(tx);
  return nodes.length;
}

// Deletes only nodes flagged sample:true (plus their shots and embeddings).
export async function deleteSampleNodes() {
  const db = await openDb();
  const tx = db.transaction(["nodes", "shots", "embeddings"], "readwrite");
  const nodes = tx.objectStore("nodes");
  let count = 0;
  const cur = nodes.openCursor();
  cur.onsuccess = () => {
    const c = cur.result;
    if (!c) return;
    if (c.value.sample === true) {
      tx.objectStore("shots").delete(c.value.id);
      tx.objectStore("embeddings").delete(c.value.id);
      c.delete();
      count++;
    }
    c.continue();
  };
  await done(tx);
  return count;
}

// ---- embeddings (separate store). Each vector records the provider and model
// that made it; vectors from different provider|model keys are never compared.
// No API key or other secret is ever written here.
export async function putEmbedding(nodeId, vec, provider, model) {
  const db = await openDb();
  const tx = db.transaction("embeddings", "readwrite");
  tx.objectStore("embeddings").put({ nodeId, vec, provider, model, time: Date.now() });
  await done(tx);
}

// Several vectors in one transaction (the indexer flushes in batches).
export async function putEmbeddingsBulk(items) { // [{ nodeId, vec, provider, model }]
  if (!items.length) return 0;
  const db = await openDb();
  const tx = db.transaction("embeddings", "readwrite");
  const st = tx.objectStore("embeddings");
  const time = Date.now();
  for (const it of items) st.put({ nodeId: it.nodeId, vec: it.vec, provider: it.provider, model: it.model, time });
  await done(tx);
  return items.length;
}

// Map nodeId -> "provider|model" for every stored vector.
export async function getEmbeddingKeys() {
  const db = await openDb();
  const all = await reqP(db.transaction("embeddings").objectStore("embeddings").getAll());
  return new Map(all.map((r) => [r.nodeId, `${r.provider}|${r.model}`]));
}

// Map nodeId -> vector, only for vectors made by `key` (provider|model).
export async function getEmbeddingMap(key) {
  const db = await openDb();
  const all = await reqP(db.transaction("embeddings").objectStore("embeddings").getAll());
  return vectorsForKey(all, key);
}

// ---- delete one node (plan comes from lib/delete.js planDelete): re-parent its children,
// then remove the node, its screenshot and its embedding vector in one transaction.
export async function applyDelete(plan) {
  if (!plan || !plan.remove) return false;
  const db = await openDb();
  const tx = db.transaction(["nodes", "shots", "embeddings"], "readwrite");
  const nodes = tx.objectStore("nodes");
  for (const p of plan.patches) {
    const g = nodes.get(p.id);
    g.onsuccess = () => { if (g.result) { g.result.parentId = p.parentId; nodes.put(g.result); } };
  }
  nodes.delete(plan.remove);
  tx.objectStore("shots").delete(plan.remove);
  tx.objectStore("embeddings").delete(plan.remove);
  await done(tx);
  return true;
}

// ---- counts and "clear everything" (settings and exclude list are NOT touched)
export async function countData() {
  const db = await openDb();
  const tx = db.transaction(["nodes", "shots", "embeddings"]);
  const c = (s) => reqP(tx.objectStore(s).count());
  const [nodes, shots, embeddings] = await Promise.all([c("nodes"), c("shots"), c("embeddings")]);
  return { nodes, shots, embeddings };
}
export async function clearAllData() {
  const db = await openDb();
  const tx = db.transaction(["nodes", "shots", "embeddings"], "readwrite");
  for (const s of ["nodes", "shots", "embeddings"]) tx.objectStore(s).clear();
  await done(tx);
}

// Health check: open, write, read and delete one temporary record (embeddings store,
// reserved id). Always cleans up. Returns { ok, step, error? }.
export async function healthProbe() {
  const id = "__health_probe__";
  let step = "open";
  try {
    const db = await openDb();
    step = "write";
    const tx = db.transaction("embeddings", "readwrite");
    tx.objectStore("embeddings").put({ nodeId: id, vec: new Float32Array(1), provider: "health", model: "health", time: Date.now() });
    await done(tx);
    step = "read";
    const got = await reqP(db.transaction("embeddings").objectStore("embeddings").get(id));
    if (!got) return { ok: false, step };
    step = "delete";
    const tx2 = db.transaction("embeddings", "readwrite");
    tx2.objectStore("embeddings").delete(id);
    await done(tx2);
    return { ok: true, step: "done" };
  } catch (e) {
    try { const db = await openDb(); const t = db.transaction("embeddings", "readwrite"); t.objectStore("embeddings").delete(id); } catch {}
    return { ok: false, step, error: e && e.message };
  }
}

// Apply a plan from lib/purge.js: re-parent survivors, then delete the chosen nodes with their
// screenshots and vectors, all in one transaction (all or nothing). Settings are never touched.
export async function applyPurge(plan) {
  if (!plan || !plan.removeIds.length) return 0;
  const db = await openDb();
  const tx = db.transaction(["nodes", "shots", "embeddings"], "readwrite");
  const nodes = tx.objectStore("nodes"), shots = tx.objectStore("shots"), vecs = tx.objectStore("embeddings");
  for (const p of plan.patches) {
    const g = nodes.get(p.id);
    g.onsuccess = () => { if (g.result) { g.result.parentId = p.parentId; nodes.put(g.result); } };
  }
  for (const id of plan.removeIds) { nodes.delete(id); shots.delete(id); vecs.delete(id); }
  await done(tx);
  return plan.removeIds.length;
}
