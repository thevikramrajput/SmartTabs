// SmartTabs AI Key Vault (Phase 4.5E).
// Encrypts BYO-AI provider API keys at rest using a non-extractable AES-GCM-256
// CryptoKey stored in a dedicated IndexedDB database ("smarttabs-ai-vault"),
// mirroring the exact pattern used in js/install-identity.js.
// Security invariants:
// - Key is generated with extractable: false and usages ['encrypt', 'decrypt'].
// - Every encryption uses a fresh 12-byte random IV and provider-scoped AAD:
//   `smarttabs:ai-key:v1:${providerId}`.
// - Plaintext keys exist ONLY in memory during request/test execution and are
//   never persisted back to chrome.storage.local, localStorage, sessionStorage, or backups.
// - Zero console.* logging of keys, ciphertext, or envelopes.

export const AI_VAULT_DB_NAME = 'smarttabs-ai-vault';
export const AI_VAULT_DB_VERSION = 1;
export const AI_VAULT_STORE = 'keys';
const MASTER_KEY_ID = 'ai-key-master-v1';

export class KeyVaultError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'KeyVaultError';
    this.code = code;
  }
}

function getCrypto(deps) {
  const c = deps?.crypto || globalThis.crypto;
  if (!c?.subtle || !c?.getRandomValues) {
    throw new KeyVaultError('WEBCRYPTO_UNAVAILABLE', 'Web Crypto API is unavailable.');
  }
  return c;
}

function bytesToBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function base64ToBytes(b64) {
  const bin = atob(String(b64 || ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function buildAad(providerId) {
  const id = String(providerId || '').trim();
  if (!id) throw new KeyVaultError('INVALID_PROVIDER_ID', 'Provider ID is required for key vault AAD.');
  return new TextEncoder().encode(`smarttabs:ai-key:v1:${id}`);
}

export function isEncryptedKeyEnvelope(value) {
  return Boolean(
    value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    value.v === 1 &&
    value.alg === 'AES-GCM' &&
    typeof value.iv === 'string' &&
    value.iv.length >= 16 &&
    typeof value.ct === 'string' &&
    value.ct.length >= 16
  );
}

function openVaultDb(deps = {}) {
  const idb = deps?.indexedDB || globalThis.indexedDB;
  if (!idb || typeof idb.open !== 'function') {
    return Promise.reject(new KeyVaultError('IDB_UNAVAILABLE', 'IndexedDB is unavailable in this runtime.'));
  }
  return new Promise((resolve, reject) => {
    let req;
    try {
      req = idb.open(AI_VAULT_DB_NAME, AI_VAULT_DB_VERSION);
    } catch (e) {
      reject(new KeyVaultError('IDB_UNAVAILABLE', e?.message || 'Could not open AI key vault database.'));
      return;
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(AI_VAULT_STORE)) {
        db.createObjectStore(AI_VAULT_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(new KeyVaultError('IDB_UNAVAILABLE', req.error?.message || 'AI key vault open failed.'));
  });
}

function createIndexedDbKeyStore(deps = {}) {
  return {
    async get() {
      const db = await openVaultDb(deps);
      return new Promise((resolve, reject) => {
        const tx = db.transaction(AI_VAULT_STORE, 'readonly');
        const req = tx.objectStore(AI_VAULT_STORE).get(MASTER_KEY_ID);
        tx.oncomplete = () => { db.close(); resolve(req?.result?.key || null); };
        tx.onerror = () => { db.close(); reject(new KeyVaultError('IDB_READ_FAILED', 'Could not read vault key.')); };
      });
    },
    async put(key) {
      const db = await openVaultDb(deps);
      return new Promise((resolve, reject) => {
        const tx = db.transaction(AI_VAULT_STORE, 'readwrite');
        tx.objectStore(AI_VAULT_STORE).put({ id: MASTER_KEY_ID, key, createdAt: Date.now() });
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => { db.close(); reject(new KeyVaultError('IDB_WRITE_FAILED', 'Could not store vault key.')); };
      });
    },
  };
}

// Ephemeral fallback ONLY for runtimes without IndexedDB (e.g. Node unit tests).
// Chrome MV3 always uses IndexedDB.
let memoryFallbackKey = null;
const memoryFallbackStore = {
  async get() { return memoryFallbackKey; },
  async put(key) { memoryFallbackKey = key; },
};

let pendingKeyPromise = null;

function resolveKeyStore(deps) {
  if (deps?.keyStore) return deps.keyStore;
  const idb = deps?.indexedDB || globalThis.indexedDB;
  if (idb && typeof idb.open === 'function') return createIndexedDbKeyStore(deps);
  return memoryFallbackStore;
}

export function isIndexedDbVaultAvailable(deps = {}) {
  const idb = deps?.indexedDB || globalThis.indexedDB;
  return Boolean(idb && typeof idb.open === 'function');
}

async function getOrCreateMasterKey(deps = {}) {
  const c = getCrypto(deps);
  const ks = resolveKeyStore(deps);
  const existing = await ks.get();
  if (existing) return existing;

  const generate = async () => {
    const again = await ks.get();
    if (again) return again;
    const key = await c.subtle.generateKey(
      { name: 'AES-GCM', length: 256 },
      false, // non-extractable device-bound key
      ['encrypt', 'decrypt']
    );
    await ks.put(key);
    return key;
  };

  if (deps?.keyStore) return generate();
  if (!pendingKeyPromise) {
    pendingKeyPromise = generate().finally(() => { pendingKeyPromise = null; });
  }
  return pendingKeyPromise;
}

/**
 * Encrypt a plaintext API key string using AES-GCM-256 with a fresh 12-byte IV
 * and provider-scoped AAD (`smarttabs:ai-key:v1:${providerId}`).
 */
export async function encryptApiKey(plainKey, providerId, deps = {}) {
  const raw = typeof plainKey === 'string' ? plainKey.trim() : '';
  if (!raw) return null;
  const c = getCrypto(deps);
  const key = await getOrCreateMasterKey(deps);
  const iv = c.getRandomValues(new Uint8Array(12));
  const aad = buildAad(providerId);
  const ctBuf = await c.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: aad, tagLength: 128 },
    key,
    new TextEncoder().encode(raw)
  );
  return {
    v: 1,
    alg: 'AES-GCM',
    iv: bytesToBase64(iv),
    ct: bytesToBase64(new Uint8Array(ctBuf)),
  };
}

/**
 * Decrypt an AES-GCM-256 envelope strictly in memory.
 * Fails closed on tampered ciphertext, wrong IV, wrong version, or wrong providerId AAD.
 */
export async function decryptApiKey(envelope, providerId, deps = {}) {
  if (!envelope) return '';
  if (!isEncryptedKeyEnvelope(envelope)) {
    throw new KeyVaultError('INVALID_ENVELOPE', 'Encrypted API key envelope is malformed.');
  }
  const c = getCrypto(deps);
  const key = await getOrCreateMasterKey(deps);
  const iv = base64ToBytes(envelope.iv);
  if (iv.length !== 12) {
    throw new KeyVaultError('INVALID_ENVELOPE', 'Encrypted API key IV length is invalid.');
  }
  const ct = base64ToBytes(envelope.ct);
  const aad = buildAad(providerId);
  try {
    const plainBuf = await c.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: aad, tagLength: 128 },
      key,
      ct
    );
    return new TextDecoder().decode(plainBuf);
  } catch {
    throw new KeyVaultError('DECRYPT_FAILED', 'Could not decrypt API key. Please re-enter it in Settings → AI.');
  }
}

/** Reset the in-memory test fallback key (for unit test isolation). */
export function resetVaultTestFallback() {
  memoryFallbackKey = null;
  pendingKeyPromise = null;
}
