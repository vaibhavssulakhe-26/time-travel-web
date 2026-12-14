// IndexedDB node store. Stores: "nodes" (metadata) and "shots" (JPEG blobs).
import { vectorsForKey } from "./search.js";
import { pickShotsToPrune, SHOT_CAP_BYTES } from "./storage.js";

const DB_NAME = "ttw";
const DB_VERSION = 4;
// Stores added by the assistant (version 3): saved chats and cached AI text. Both hold only derived text
// plus the ids of the pages it came from (nodeIds), so deleting a page can remove what was built from it.
export const ASSIST_STORES = ["chats", "summaries"];

let dbPromise = null;

// Safe upgrade: only creates what is missing; existing stores and rows are never touched.
export function upgradeDb(db, old) {
  if (old < 1) {
    const nodes = db.createObjectStore("nodes", { keyPath: "id" });
    nodes.createIndex("time", "time");
    nodes.createIndex("url", "url");
    const shots = db.createObjectStore("shots", { keyPath: "nodeId" });
    shots.createIndex("time", "time");
  }
  if (old < 2) db.createObjectStore("embeddings", { keyPath: "nodeId" });
  if (old < 3) {
    db.createObjectStore("chats", { keyPath: "id" });
    db.createObjectStore("summaries", { keyPath: "key" });
  }
  // v4: named research/study sessions. Nothing existing is touched; older pages simply have no sessionId.
  if (old < 4) db.createObjectStore("sessions", { keyPath: "id" });
}

// Does a stored chat or cache record depend on one of the removed pages? removed === null means "everything".
export function assistTouched(rec, removed) {
  if (removed === null) return true;
  return !!rec && Array.isArray(rec.nodeIds) && rec.nodeIds.some((id) => removed.has(id));
}

// Inside an open transaction that includes the assistant stores: delete every record built from removed pages.
export function cleanAssistStores(tx, removed) {
  for (const name of ASSIST_STORES) {
    const st = tx.objectStore(name);
    if (removed === null) { st.clear(); continue; }
    const cur = st.openCursor();
    cur.onsuccess = () => {
      const c = cur.result;
      if (!c) return;
      if (assistTouched(c.value, removed)) c.delete();
      c.continue();
    };
  }
}

export function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (ev) => upgradeDb(req.result, ev.oldVersion);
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

// Cloud sync marks (syncedAt + syncHash). One transaction; never creates a node, so a page deleted meanwhile stays deleted.
export async function markSynced(items) { // [{ id, syncedAt, syncHash }]
  if (!items.length) return 0;
  const db = await openDb();
  const tx = db.transaction("nodes", "readwrite");
  const st = tx.objectStore("nodes");
  for (const it of items) {
    const g = st.get(it.id);
    g.onsuccess = () => { if (g.result) st.put({ ...g.result, syncedAt: it.syncedAt, syncHash: it.syncHash }); };
  }
  await done(tx);
  return items.length;
}
// Forget every sync mark (after the cloud copy was deleted, or on disconnect). Page data itself is untouched.
export async function clearSyncMarks() {
  const db = await openDb();
  const tx = db.transaction("nodes", "readwrite");
  const st = tx.objectStore("nodes");
  const cur = st.openCursor();
  cur.onsuccess = () => {
    const c = cur.result;
    if (!c) return;
    if (c.value.syncedAt || c.value.syncHash) { const { syncedAt, syncHash, ...rest } = c.value; c.update(rest); }
    c.continue();
  };
  await done(tx);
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
  const tx = db.transaction(["nodes", "shots", "embeddings", ...ASSIST_STORES], "readwrite");
  const nodes = tx.objectStore("nodes");
  let count = 0;
  const removedSample = new Set();
  const cur = nodes.openCursor();
  cur.onsuccess = () => {
    const c = cur.result;
    if (!c) { cleanAssistStores(tx, removedSample); return; }
    if (c.value.sample === true) {
      removedSample.add(c.value.id);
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
  const tx = db.transaction(["nodes", "shots", "embeddings", ...ASSIST_STORES], "readwrite");
  const nodes = tx.objectStore("nodes");
  for (const p of plan.patches) {
    const g = nodes.get(p.id);
    g.onsuccess = () => { if (g.result) { g.result.parentId = p.parentId; if (g.result.parentConfidence) g.result.parentConfidence = p.parentId ? "inferred" : "unknown"; nodes.put(g.result); } };
  }
  cleanAssistStores(tx, new Set([plan.remove]));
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
  const tx = db.transaction(["nodes", "shots", "embeddings", "sessions", ...ASSIST_STORES], "readwrite");
  for (const s of ["nodes", "shots", "embeddings", "sessions"]) tx.objectStore(s).clear();
  cleanAssistStores(tx, null);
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
  const tx = db.transaction(["nodes", "shots", "embeddings", ...ASSIST_STORES], "readwrite");
  const nodes = tx.objectStore("nodes"), shots = tx.objectStore("shots"), vecs = tx.objectStore("embeddings");
  cleanAssistStores(tx, new Set(plan.removeIds));
  for (const p of plan.patches) {
    const g = nodes.get(p.id);
    g.onsuccess = () => { if (g.result) { g.result.parentId = p.parentId; if (g.result.parentConfidence) g.result.parentConfidence = p.parentId ? "inferred" : "unknown"; nodes.put(g.result); } };
  }
  for (const id of plan.removeIds) { nodes.delete(id); shots.delete(id); vecs.delete(id); }
  await done(tx);
  return plan.removeIds.length;
}

// ---- assistant stores (chats, cached summaries). Small helpers; the assistant is loaded lazily.
export async function getAllChats() {
  const db = await openDb();
  return (await reqP(db.transaction("chats").objectStore("chats").getAll())).sort((a, b) => b.updated - a.updated);
}
export async function putChat(chat) {
  const db = await openDb();
  const tx = db.transaction("chats", "readwrite");
  tx.objectStore("chats").put(chat);
  await done(tx);
}
export async function deleteChat(id) {
  const db = await openDb();
  const tx = db.transaction("chats", "readwrite");
  tx.objectStore("chats").delete(id);
  await done(tx);
}
export async function getCached(key) {
  const db = await openDb();
  return reqP(db.transaction("summaries").objectStore("summaries").get(key));
}
export async function getCachedByPrefix(prefix) {
  const db = await openDb();
  const all = await reqP(db.transaction("summaries").objectStore("summaries").getAll());
  return all.filter((r) => r.key.startsWith(prefix));
}
export async function putCached(rec) { // { key, kind, nodeIds, text, time }
  const db = await openDb();
  const tx = db.transaction("summaries", "readwrite");
  tx.objectStore("summaries").put({ ...rec, time: rec.time || Date.now() });
  await done(tx);
}

// ---- sessions (research / study)
export async function getAllSessions() {
  const db = await openDb();
  return (await reqP(db.transaction("sessions").objectStore("sessions").getAll())).sort((a, b) => b.startedAt - a.startedAt);
}
export async function putSession(session) {
  const db = await openDb();
  const tx = db.transaction("sessions", "readwrite");
  tx.objectStore("sessions").put(session);
  await done(tx);
}
export async function putSessionsBulk(list) {
  if (!list.length) return 0;
  const db = await openDb();
  const tx = db.transaction("sessions", "readwrite");
  for (const s of list) tx.objectStore("sessions").put(s);
  await done(tx);
  return list.length;
}
