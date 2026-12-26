// SmartTabs — Installation Identity Foundation (Phase 4.4A)
//
// Security model:
// - Uses ECDSA P-256 via Web Crypto API with a NON-EXTRACTABLE private CryptoKey.
// - Stores the private CryptoKey strictly in a DEDICATED IndexedDB database
//   ("smarttabs-identity"), completely separate from the existing "bettertab" v1
//   wallpaper database and completely separate from chrome.storage.local / localStorage / backups.
// - Chrome MV3 compatibility: both New Tab pages and the MV3 service worker share the
//   extension origin's IndexedDB, which natively structured-clones non-extractable CryptoKeys
//   across service worker restarts and browser restarts.
// - NEVER silently regenerates a replacement private key if a metadata record indicates
//   an identity already exists while the CryptoKey is missing or corrupted.

export const IDENTITY_DB_NAME = 'smarttabs-identity';
export const IDENTITY_DB_VERSION = 1;
export const IDENTITY_STORE = 'keys';
export const POP_PROTOCOL_VERSION = '3';
const ACTIVE_RECORD_ID = 'active';
const META_RECORD_ID = 'meta';

const VALID_PURPOSES = new Set([
  'connect',
  'rotate_key',
  'revoke',
  'switch_account',
  'session_read',
  'session_refresh',
  'disconnect',
  'spotify_api',
  'app_config_read',
  'app_config_write',
  'app_config_test',
  'app_config_delete',
]);
const B64URL_32_RE = /^[A-Za-z0-9_-]{43}$/;
const STRICT_ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

export class IdentityError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'IdentityError';
    this.code = code;
  }
}

function getCrypto(deps) {
  const c = deps?.crypto || globalThis.crypto;
  if (!c?.subtle || !c?.getRandomValues) {
    throw new IdentityError('WEBCRYPTO_UNAVAILABLE', 'Web Crypto API is unavailable.');
  }
  return c;
}

function getIdb(deps) {
  const idb = deps?.indexedDB || globalThis.indexedDB;
  if (!idb || typeof idb.open !== 'function') {
    throw new IdentityError('IDB_UNAVAILABLE', 'IndexedDB is unavailable.');
  }
  return idb;
}

function bytesToBase64Url(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function bytesToHex(bytes) {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) hex += bytes[i].toString(16).padStart(2, '0');
  return hex;
}

/** Validate strictly public ECDSA P-256 JWK (never accepts private parameter `d`). */
export function sanitizePublicEcJwk(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new IdentityError('IDENTITY_CORRUPTED', 'Public key record is malformed.');
  }
  if ('d' in raw && raw.d !== undefined) {
    throw new IdentityError('IDENTITY_PRIVATE_KEY_REJECTED', 'Public JWK must not include private parameter d.');
  }
  if (raw.kty !== 'EC' || raw.crv !== 'P-256' || !B64URL_32_RE.test(raw.x || '') || !B64URL_32_RE.test(raw.y || '')) {
    throw new IdentityError('IDENTITY_CORRUPTED', 'Public key must be a valid ECDSA P-256 JWK.');
  }
  return { kty: 'EC', crv: 'P-256', x: raw.x, y: raw.y };
}

/** Canonical SHA-256 JWK thumbprint (matches backend `computeJwkThumbprint`). */
export async function computeJwkThumbprint(jwk, deps = {}) {
  const pub = sanitizePublicEcJwk(jwk);
  const canonical = JSON.stringify({ crv: pub.crv, kty: pub.kty, x: pub.x, y: pub.y });
  const digest = await getCrypto(deps).subtle.digest('SHA-256', new TextEncoder().encode(canonical));
  return bytesToHex(new Uint8Array(digest));
}

function openIdentityDb(deps = {}) {
  const idb = getIdb(deps);
  return new Promise((resolve, reject) => {
    let req;
    try {
      req = idb.open(IDENTITY_DB_NAME, IDENTITY_DB_VERSION);
    } catch (e) {
      reject(new IdentityError('IDB_UNAVAILABLE', e?.message || 'Could not open identity database.'));
      return;
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDENTITY_STORE)) {
        db.createObjectStore(IDENTITY_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(new IdentityError('IDB_UNAVAILABLE', req.error?.message || 'Identity database open failed.'));
  });
}

async function idbGet(key, deps) {
  const db = await openIdentityDb(deps);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDENTITY_STORE, 'readonly');
    const req = tx.objectStore(IDENTITY_STORE).get(key);
    req.onsuccess = () => resolve(req.result ?? null);
    req.onerror = () => reject(new IdentityError('IDB_ERROR', req.error?.message || 'Identity read failed.'));
    tx.oncomplete = () => { try { db.close?.(); } catch {} };
  });
}

async function idbPutMany(records, deps) {
  const db = await openIdentityDb(deps);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDENTITY_STORE, 'readwrite');
    const store = tx.objectStore(IDENTITY_STORE);
    for (const r of records) store.put(r);
    tx.oncomplete = () => { try { db.close?.(); } catch {} resolve(); };
    tx.onerror = () => reject(new IdentityError('IDB_ERROR', tx.error?.message || 'Identity write failed.'));
  });
}

async function idbDeleteMany(keys, deps) {
  const db = await openIdentityDb(deps);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDENTITY_STORE, 'readwrite');
    const store = tx.objectStore(IDENTITY_STORE);
    for (const k of keys) store.delete(k);
    tx.oncomplete = () => { try { db.close?.(); } catch {} resolve(); };
    tx.onerror = () => reject(new IdentityError('IDB_ERROR', tx.error?.message || 'Identity delete failed.'));
  });
}

function isUsablePrivateKey(key) {
  return (
    Boolean(key) &&
    typeof key === 'object' &&
    key.type === 'private' &&
    key.extractable === false &&
    key.algorithm?.name === 'ECDSA' &&
    key.algorithm?.namedCurve === 'P-256'
  );
}

async function generateKeyMaterial(deps) {
  const c = getCrypto(deps);
  const pair = await c.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    false, // NON-EXTRACTABLE private key
    ['sign', 'verify']
  );
  if (pair.privateKey.extractable !== false) {
    throw new IdentityError('KEY_NOT_PROTECTED', 'Private key must be non-extractable.');
  }
  const exported = await c.subtle.exportKey('jwk', pair.publicKey);
  const publicKeyJwk = sanitizePublicEcJwk(exported);
  const thumbprint = await computeJwkThumbprint(publicKeyJwk, deps);
  return { privateKey: pair.privateKey, publicKeyJwk, thumbprint };
}

/**
 * Inspect local installation identity status WITHOUT modifying IndexedDB or leaking secrets.
 */
export async function getStoredIdentityStatus(deps = {}) {
  const [active, meta] = await Promise.all([
    idbGet(ACTIVE_RECORD_ID, deps),
    idbGet(META_RECORD_ID, deps),
  ]);
  if (!active && !meta) return { state: 'missing', installId: null, thumbprint: null };
  if (!active && meta) return { state: 'key_missing', installId: meta.installId || null, thumbprint: meta.thumbprint || null };
  if (!isUsablePrivateKey(active.privateKey) || !active.installId || !active.publicKeyJwk) {
    return { state: 'corrupted', installId: active.installId || meta?.installId || null, thumbprint: active.thumbprint || meta?.thumbprint || null };
  }
  return {
    state: 'ready',
    installId: active.installId,
    thumbprint: active.thumbprint,
    createdAt: active.createdAt,
  };
}

/**
 * Load existing installation identity, or create a brand-new one ONLY on a clean install.
 * NEVER silently generates a replacement key when metadata indicates a prior active identity
 * exists but the private key is missing or corrupted.
 */
export async function ensureInstallIdentity({ allowCreate = true, expectThumbprint = null } = {}, deps = {}) {
  const [active, meta] = await Promise.all([
    idbGet(ACTIVE_RECORD_ID, deps),
    idbGet(META_RECORD_ID, deps),
  ]);

  if (active) {
    if (!isUsablePrivateKey(active.privateKey) || !active.installId || !active.publicKeyJwk) {
      throw new IdentityError('IDENTITY_KEY_CORRUPTED', 'Stored installation private key is corrupted. Explicit recovery is required.');
    }
    const pub = sanitizePublicEcJwk(active.publicKeyJwk);
    const thumb = await computeJwkThumbprint(pub, deps);
    if (thumb !== active.thumbprint || (expectThumbprint && thumb !== expectThumbprint)) {
      throw new IdentityError('IDENTITY_KEY_CORRUPTED', 'Stored installation key thumbprint mismatch. Explicit recovery is required.');
    }
    return {
      installId: active.installId,
      publicKeyJwk: pub,
      thumbprint: thumb,
      createdAt: active.createdAt,
      created: false,
    };
  }

  // Refuse silent regeneration when prior registration metadata exists!
  if (meta) {
    throw new IdentityError('IDENTITY_KEY_MISSING', 'Installation private key is missing while identity metadata exists. Explicit recovery is required.');
  }

  if (!allowCreate) {
    throw new IdentityError('IDENTITY_NOT_FOUND', 'No local installation identity exists.');
  }

  const c = getCrypto(deps);
  const installId = c.randomUUID();
  const createdAt = Date.now();
  const mat = await generateKeyMaterial(deps);

  const activeRec = {
    id: ACTIVE_RECORD_ID,
    installId,
    publicKeyJwk: mat.publicKeyJwk,
    thumbprint: mat.thumbprint,
    privateKey: mat.privateKey,
    createdAt,
  };
  const metaRec = {
    id: META_RECORD_ID,
    installId,
    thumbprint: mat.thumbprint,
    createdAt,
  };

  await idbPutMany([activeRec, metaRec], deps);
  return {
    installId,
    publicKeyJwk: mat.publicKeyJwk,
    thumbprint: mat.thumbprint,
    createdAt,
    created: true,
  };
}

/** Export ONLY the public installation identity (never exposes private key). */
export async function exportPublicIdentity(deps = {}) {
  const ident = await ensureInstallIdentity({ allowCreate: false }, deps);
  return {
    install_id: ident.installId,
    public_key_jwk: ident.publicKeyJwk,
    pubkey_thumbprint: ident.thumbprint,
  };
}

/**
 * Generate a fresh ECDSA P-256 candidate keypair for explicit key rotation
 * (does NOT overwrite the active key until backend rotation succeeds).
 */
export async function prepareKeyRotation(deps = {}) {
  const current = await ensureInstallIdentity({ allowCreate: false }, deps);
  const next = await generateKeyMaterial(deps);
  return {
    installId: current.installId,
    previousThumbprint: current.thumbprint,
    newPublicKeyJwk: next.publicKeyJwk,
    newThumbprint: next.thumbprint,
    commit: async () => {
      const activeRec = {
        id: ACTIVE_RECORD_ID,
        installId: current.installId,
        publicKeyJwk: next.publicKeyJwk,
        thumbprint: next.thumbprint,
        privateKey: next.privateKey,
        createdAt: Date.now(),
      };
      const metaRec = {
        id: META_RECORD_ID,
        installId: current.installId,
        thumbprint: next.thumbprint,
        createdAt: activeRec.createdAt,
      };
      await idbPutMany([activeRec, metaRec], deps);
      return { installId: current.installId, thumbprint: next.thumbprint, publicKeyJwk: next.publicKeyJwk };
    },
  };
}

/** Explicit local wipe used only for user-confirmed reinstall/recovery reset. */
export async function clearInstallIdentity(deps = {}) {
  await idbDeleteMany([ACTIVE_RECORD_ID, META_RECORD_ID], deps);
}

/* ---------------- PoP Protocol v3 (Phase 4.4B.2) ---------------- */

function rfc3986Encode(str) {
  return encodeURIComponent(str).replace(/[!'()*]/g, (ch) =>
    `%${ch.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

function canonicalRequestPath(rawPath) {
  const pathOnly = String(rawPath || '/').split('?')[0].split('#')[0].trim();
  if (!pathOnly.startsWith('/')) return `/${pathOnly}`;
  if (pathOnly.length > 1 && pathOnly.endsWith('/')) return pathOnly.slice(0, -1);
  return pathOnly || '/';
}

/**
 * POP-02: Deterministic canonical query-string encoding (matches smarttabs-auth/lib/pop-protocol.ts).
 * Rejects malformed percent-encoding, empty parameter names, and duplicate parameter keys.
 */
export function canonicalizeQueryString(rawInput) {
  if (rawInput == null) return '';
  let s = String(rawInput).split('#')[0];
  const qIdx = s.indexOf('?');
  if (qIdx >= 0) s = s.slice(qIdx + 1);
  else if (s.startsWith('/')) return '';
  if (!s) return '';

  const pairs = [];
  const seenKeys = new Set();

  for (const part of s.split('&')) {
    if (!part) continue;
    const eq = part.indexOf('=');
    const rawKey = eq >= 0 ? part.slice(0, eq) : part;
    const rawVal = eq >= 0 ? part.slice(eq + 1) : '';
    let decKey;
    let decVal;
    try {
      decKey = decodeURIComponent(rawKey.replace(/\+/g, '%20'));
      decVal = decodeURIComponent(rawVal.replace(/\+/g, '%20'));
    } catch {
      throw new IdentityError('INVALID_QUERY', 'Malformed percent-encoding in query string.');
    }
    if (!decKey) throw new IdentityError('INVALID_QUERY', 'Empty query parameter name is not permitted.');
    const encKey = rfc3986Encode(decKey);
    const encVal = rfc3986Encode(decVal);
    if (seenKeys.has(encKey)) {
      throw new IdentityError('INVALID_QUERY', `Duplicate query parameter is not permitted: ${encKey}`);
    }
    seenKeys.add(encKey);
    pairs.push([encKey, encVal]);
  }

  pairs.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return pairs.map(([k, v]) => `${k}=${v}`).join('&');
}

/** POP-04: Fixed-precision canonical UTC ISO-8601 timestamp (`YYYY-MM-DDTHH:mm:ss.sssZ`). */
export function canonicalIsoTimestamp(raw) {
  if (typeof raw !== 'string') throw new IdentityError('INVALID_TIMESTAMP', 'Invalid timestamp.');
  const trimmed = raw.trim();
  if (!STRICT_ISO_RE.test(trimmed)) {
    throw new IdentityError('INVALID_TIMESTAMP', 'Timestamp must be strict ISO-8601 UTC/offset format.');
  }
  const ms = Date.parse(trimmed);
  if (!Number.isFinite(ms)) throw new IdentityError('INVALID_TIMESTAMP', 'Invalid timestamp value.');
  return new Date(ms).toISOString();
}

/** SHA-256 hex digest of raw UTF-8 body string (or empty string digest). */
export async function sha256Hex(rawBody, deps = {}) {
  const bytes = rawBody != null && String(rawBody).length > 0
    ? new TextEncoder().encode(String(rawBody))
    : new Uint8Array(0);
  const digest = await getCrypto(deps).subtle.digest('SHA-256', bytes);
  return bytesToHex(new Uint8Array(digest));
}

function lp(value) {
  const s = String(value);
  return `${new TextEncoder().encode(s).byteLength}:${s}`;
}

/**
 * Unambiguous UTF-8 byte-length-prefixed canonical PoP v3 payload.
 * Must stay byte-for-byte identical to smarttabs-auth/lib/pop-protocol.ts.
 */
export function buildCanonicalPopPayloadV3({
  purpose,
  installId,
  pubkeyThumbprint,
  httpMethod,
  requestPath,
  queryString = '',
  bodySha256,
  challengeId,
  nonce,
  expiresAt,
}) {
  if (!VALID_PURPOSES.has(purpose)) {
    throw new IdentityError('INVALID_PURPOSE', `Unsupported PoP purpose: ${purpose}`);
  }
  return [
    `smarttabs:pop:v${POP_PROTOCOL_VERSION}`,
    lp(purpose),
    lp(String(installId || '').toLowerCase()),
    lp(String(pubkeyThumbprint || '').toLowerCase()),
    lp(String(httpMethod || 'GET').toUpperCase()),
    lp(canonicalRequestPath(requestPath)),
    lp(canonicalizeQueryString(queryString)),
    lp(String(bodySha256 || '').toLowerCase()),
    lp(String(challengeId || '').toLowerCase()),
    lp(String(nonce || '')),
    lp(canonicalIsoTimestamp(expiresAt)),
  ].join('\n');
}

/**
 * Sign a PoP v3 challenge and return the required HTTP headers.
 * Never exposes the non-extractable private CryptoKey.
 */
export async function createPopV3Headers(
  { purpose, httpMethod, requestPath, queryString = '', body = null, challenge },
  deps = {}
) {
  const active = await idbGet(ACTIVE_RECORD_ID, deps);
  if (!active) {
    const meta = await idbGet(META_RECORD_ID, deps);
    throw new IdentityError(
      meta ? 'IDENTITY_KEY_MISSING' : 'IDENTITY_NOT_FOUND',
      meta ? 'Installation private key is missing.' : 'No local installation identity found.'
    );
  }
  if (!isUsablePrivateKey(active.privateKey) || !active.installId || !active.thumbprint) {
    throw new IdentityError('IDENTITY_KEY_CORRUPTED', 'Stored installation private key is corrupted.');
  }
  if (!challenge?.challenge_id || !challenge?.nonce || !challenge?.expires_at) {
    throw new IdentityError('INVALID_CHALLENGE', 'Valid server challenge is required.');
  }

  const canonExpires = canonicalIsoTimestamp(challenge.expires_at);
  const canonQuery = canonicalizeQueryString(queryString);
  const bodySha256 = await sha256Hex(body, deps);
  const payload = buildCanonicalPopPayloadV3({
    purpose,
    installId: active.installId,
    pubkeyThumbprint: active.thumbprint,
    httpMethod,
    requestPath,
    queryString: canonQuery,
    bodySha256,
    challengeId: challenge.challenge_id,
    nonce: challenge.nonce,
    expiresAt: canonExpires,
  });

  const sigBuf = await getCrypto(deps).subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    active.privateKey,
    new TextEncoder().encode(payload)
  );

  return {
    'X-Pop-Version': POP_PROTOCOL_VERSION,
    'X-Install-Id': active.installId,
    'X-Pop-Key-Thumbprint': active.thumbprint,
    'X-Pop-Challenge-Id': challenge.challenge_id,
    'X-Pop-Nonce': challenge.nonce,
    'X-Pop-Expires-At': canonExpires,
    'X-Pop-Signature': bytesToBase64Url(new Uint8Array(sigBuf)),
  };
}

/**
 * Execute a protected API request with a fresh single-use PoP v3 challenge per call.
 * Binds canonical query string, retries at most ONCE on challenge expiry, and NEVER falls back to bearer-only auth.
 */
export async function fetchWithPop(
  { apiBase, path, method = 'GET', body = null, purpose, sessionToken },
  deps = {}
) {
  const fetchFn = deps.fetch || globalThis.fetch;
  if (typeof fetchFn !== 'function') {
    throw new IdentityError('FETCH_UNAVAILABLE', 'fetch is unavailable.');
  }
  if (!sessionToken) {
    throw new IdentityError('MISSING_SESSION', 'SmartTabs session token is required.');
  }

  const ident = await ensureInstallIdentity({ allowCreate: false }, deps);
  const pathNoHash = String(path).split('#')[0];
  const qIdx = pathNoHash.indexOf('?');
  const reqPath = canonicalRequestPath(pathNoHash);
  const canonQuery = qIdx >= 0 ? canonicalizeQueryString(pathNoHash.slice(qIdx)) : '';
  const targetUrl = `${apiBase}${reqPath}${canonQuery ? `?${canonQuery}` : ''}`;
  const upperMethod = String(method).toUpperCase();
  const rawBody = body == null ? null : (typeof body === 'string' ? body : JSON.stringify(body));

  const runOnce = async () => {
    const chRes = await fetchFn(`${apiBase}/api/v1/install/challenge`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${sessionToken}`,
        'X-Install-Id': ident.installId,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ purpose, http_method: upperMethod, request_path: reqPath, query_string: canonQuery }),
    });
    const chJson = await chRes.json().catch(() => null);
    if (!chRes.ok || !chJson?.success || !chJson?.data) {
      throw new IdentityError('CHALLENGE_FAILED', chJson?.error?.message || 'Could not obtain proof-of-possession challenge.');
    }

    const popHeaders = await createPopV3Headers(
      { purpose, httpMethod: upperMethod, requestPath: reqPath, queryString: canonQuery, body: rawBody, challenge: chJson.data },
      deps
    );

    const headers = {
      Authorization: `Bearer ${sessionToken}`,
      ...popHeaders,
    };
    if (rawBody != null) headers['Content-Type'] = 'application/json';

    return fetchFn(targetUrl, {
      method: upperMethod,
      headers,
      body: rawBody,
    });
  };

  const first = await runOnce();
  if (first.status !== 401) return first;

  // Allow exactly ONE retry only when the server explicitly signals challenge expiry
  const cloneJson = await first.clone().json().catch(() => null);
  if (cloneJson?.error?.message && /expired/i.test(cloneJson.error.message) && /challenge/i.test(cloneJson.error.message)) {
    return runOnce();
  }
  return first;
}

/**
 * AUDIT-01: Start or reconnect Spotify OAuth via POST /api/v1/spotify/connect.
 * - For an unregistered install_id (connect-challenge returns 404), performs the one-time bootstrap.
 * - For an already-registered active identity (even after disconnect, expiry, or token revocation),
 *   signs the scoped recovery challenge with the existing non-extractable private key.
 * - Never silently regenerates a missing or corrupted private key.
 */
export async function connectWithPop({ apiBase }, deps = {}) {
  const fetchFn = deps.fetch || globalThis.fetch;
  if (typeof fetchFn !== 'function') {
    throw new IdentityError('FETCH_UNAVAILABLE', 'fetch is unavailable.');
  }
  const ident = await ensureInstallIdentity({ allowCreate: true }, deps);
  const rawBody = JSON.stringify({ install_id: ident.installId });

  const chRes = await fetchFn(`${apiBase}/api/v1/install/connect-challenge`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: rawBody,
  });

  if (chRes.status === 404) {
    // One-time bootstrap for a brand-new unregistered installation
    return fetchFn(`${apiBase}/api/v1/spotify/connect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: rawBody,
    });
  }

  const chJson = await chRes.json().catch(() => null);
  if (!chRes.ok || !chJson?.success || !chJson?.data) {
    throw new IdentityError('CHALLENGE_FAILED', chJson?.error?.message || 'Could not obtain reconnect challenge.');
  }

  const popHeaders = await createPopV3Headers(
    {
      purpose: 'connect',
      httpMethod: 'POST',
      requestPath: '/api/v1/spotify/connect',
      queryString: '',
      body: rawBody,
      challenge: chJson.data,
    },
    deps
  );

  return fetchFn(`${apiBase}/api/v1/spotify/connect`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...popHeaders,
    },
    body: rawBody,
  });
}
