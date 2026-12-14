// Optional passphrase encryption of the url and title before cloud upload. Built-in Web Crypto only.
// AES-256-GCM; the key comes from the passphrase with PBKDF2-SHA-256 and a random 16-byte salt per record;
// every encrypted field gets its own random 12-byte IV. The passphrase is never stored or uploaded: it lives in
// the memory of the dashboard page until it is closed. If it is forgotten, the cloud copy cannot be read.
export const PBKDF2_ITERATIONS = 600000;
export const MIN_PASSPHRASE = 12;
export const VERSION = "v1";
export class CryptoFieldError extends Error { constructor(kind, msg) { super(msg || kind); this.name = "CryptoFieldError"; this.kind = kind; } }

const enc = new TextEncoder(), dec = new TextDecoder();
const subtle = () => { const s = globalThis.crypto && globalThis.crypto.subtle; if (!s) throw new CryptoFieldError("unsupported", "Web Crypto is not available"); return s; };
export const toB64 = (u8) => { let s = ""; for (const b of u8) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
export const fromB64 = (t) => { const s = atob(t.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (t.length % 4)) % 4)); return Uint8Array.from(s, (c) => c.charCodeAt(0)); };
const rand = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));

export function checkPassphrase(p) {
  if (typeof p !== "string" || p.length < MIN_PASSPHRASE) throw new CryptoFieldError("weak", `Use a passphrase of at least ${MIN_PASSPHRASE} characters.`);
}

export async function deriveKey(passphrase, salt, iterations = PBKDF2_ITERATIONS) {
  const base = await subtle().importKey("raw", enc.encode(passphrase), "PBKDF2", false, ["deriveKey"]);
  return subtle().deriveKey({ name: "PBKDF2", salt, iterations, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

// "v1.<salt>.<iv>.<ciphertext>" (base64url). aad binds the ciphertext to its document id and field name.
async function sealWith(key, salt, text, aad) {
  const iv = rand(12);
  const ct = new Uint8Array(await subtle().encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(aad) }, key, enc.encode(text)));
  return [VERSION, toB64(salt), toB64(iv), toB64(ct)].join(".");
}

// Encrypts { url, title } for one record: one random salt (one key derivation) and a fresh IV for each field.
export async function encryptRecord(passphrase, id, fields, iterations = PBKDF2_ITERATIONS) {
  checkPassphrase(passphrase);
  const salt = rand(16);
  const key = await deriveKey(passphrase, salt, iterations);
  const out = {};
  for (const [name, value] of Object.entries(fields)) out[name] = await sealWith(key, salt, String(value == null ? "" : value), `${id}|${name}`);
  return out;
}

export async function decryptField(passphrase, sealed, id, name, iterations = PBKDF2_ITERATIONS) {
  const parts = String(sealed).split(".");
  if (parts.length !== 4 || parts[0] !== VERSION) throw new CryptoFieldError("format", "Not an encrypted value");
  try {
    const key = await deriveKey(passphrase, fromB64(parts[1]), iterations);
    const pt = await subtle().decrypt({ name: "AES-GCM", iv: fromB64(parts[2]), additionalData: enc.encode(`${id}|${name}`) }, key, fromB64(parts[3]));
    return dec.decode(pt);
  } catch (e) {
    if (e instanceof CryptoFieldError) throw e;
    throw new CryptoFieldError("passphrase", "Wrong passphrase, or the data was changed");
  }
}

// A small encrypted check value kept locally, so a typed passphrase can be tested without storing it.
export async function makeCheck(passphrase, iterations = PBKDF2_ITERATIONS) { return (await encryptRecord(passphrase, "check", { v: "ttw-check" }, iterations)).v; }
export async function verifyCheck(passphrase, check, iterations = PBKDF2_ITERATIONS) {
  try { return (await decryptField(passphrase, check, "check", "v", iterations)) === "ttw-check"; } catch { return false; }
}

// The cloud document of a page with url and title sealed. The website name is dropped so the host is not leaked either.
export async function sealPageDoc(passphrase, doc, iterations = PBKDF2_ITERATIONS) {
  const sealed = await encryptRecord(passphrase, doc.id, { url: doc.url, title: doc.title }, iterations);
  return { ...doc, url: sealed.url, title: sealed.title, domain: null, enc: true };
}
