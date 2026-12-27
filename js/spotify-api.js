// SmartTabs Hosted Spotify Proxy Client (Phase 4.4D).
//
// Security model:
// - ZERO direct calls to api.spotify.com or accounts.spotify.com.
// - ZERO Spotify access tokens, refresh tokens, Client IDs, Client Secrets, or PKCE verifiers
//   stored in Chrome storage, localStorage, messages, URLs, logs, or backups.
// - Stores ONLY the opaque SmartTabs session credential + minimal display metadata in
//   chrome.storage.local["spotify:session"] (strictly excluded from exportBackup() allowlist).
// - Every protected request attaches PoP v3 proof signed by the non-extractable ECDSA P-256
//   private key stored in IndexedDB ("smarttabs-identity") via js/install-identity.js.
// - Pairing secret stays strictly in memory during active OAuth polling.
// - Never silently regenerates a missing or corrupted installation identity key.

import * as store from './store.js';
import {
  connectWithPop,
  ensureInstallIdentity,
  exportPublicIdentity,
  fetchWithPop,
  getStoredIdentityStatus,
  IdentityError,
} from './install-identity.js';

export const SPOTIFY_SESSION_KEY = 'spotify:session';
export const LEGACY_SPOTIFY_AUTH_KEY = 'spotify:auth';
export const SPOTIFY_OPEN_URL = 'https://open.spotify.com/';

export const SPOTIFY_CACHE_TTLS = {
  playback: 5000,
  recent: 60 * 1000,
  playlists: 5 * 60000,
  tracks: 5 * 60000,
  albums: 5 * 60000,
  search: 45 * 1000,
};

const ALLOWED_IMAGE_HOSTS = new Set([
  'i.scdn.co',
  'mosaic.scdn.co',
  'image-cdn-ak.spotifycdn.com',
  'image-cdn-fa.spotifycdn.com',
  'seeded-session-images.scdn.co',
  'lineup-images.scdn.co',
  'thisis-images.spotifycdn.com',
  'wrapped-images.spotifycdn.com',
  'pickasso.spotifycdn.com',
]);

const POLL_INTERVAL_MS = 2000;
const REFRESH_BUFFER_MS = 5 * 60 * 1000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/* ---------------- URL & text sanitization ---------------- */

const cleanText = (v, max = 140) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** Validate external links strictly against https://open.spotify.com/* or spotify:* URIs. */
export function safeSpotifyUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return '';
  const s = raw.trim();
  if (/^spotify:(track|album|artist|playlist|show|episode|user):[A-Za-z0-9:_-]+$/i.test(s)) return s;
  try {
    const u = new URL(s);
    if (u.protocol === 'https:' && u.hostname.toLowerCase() === 'open.spotify.com') return u.href;
  } catch { /* reject */ }
  return '';
}

/** Validate artwork URLs strictly against HTTPS + Spotify CDN hosts. */
export function safeSpotifyImageUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return '';
  try {
    const u = new URL(raw.trim());
    const host = u.hostname.toLowerCase();
    if (
      u.protocol === 'https:' &&
      (ALLOWED_IMAGE_HOSTS.has(host) || host.endsWith('.scdn.co') || host.endsWith('.spotifycdn.com'))
    ) {
      return u.href;
    }
  } catch { /* reject */ }
  return '';
}

/**
 * Validate SmartTabs hosted backend URL.
 * Requires HTTPS (allows http://localhost or http://127.0.0.1 for local dev only).
 * Strips trailing slash, path, query, and fragment to enforce exact origin.
 */
export function normalizeBackendUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  let u;
  try { u = new URL(s); } catch {
    throw new SpotifyError('invalid_backend_url', 'Enter a valid SmartTabs backend URL (https://…).');
  }
  const host = u.hostname.toLowerCase();
  const isLocal = host === 'localhost' || host === '127.0.0.1';
  if (u.protocol !== 'https:' && !(isLocal && u.protocol === 'http:')) {
    throw new SpotifyError('invalid_backend_url', 'Backend URL must use HTTPS (localhost allowed for dev).');
  }
  return u.origin;
}

/**
 * Synchronously request optional single-origin host permission for a custom/staging backend URL.
 * Must be invoked directly inside a user click handler before any `await` (Chrome MV3 gesture rule).
 */
export function requestBackendOriginPermission(rawUrl, deps = {}) {
  let origin = '';
  try { origin = normalizeBackendUrl(rawUrl || ''); } catch { return Promise.resolve(false); }
  if (!origin) return Promise.resolve(false);
  const permsApi = deps.permissions || globalThis.chrome?.permissions;
  if (!permsApi?.request) return Promise.resolve(true);
  try {
    return Promise.resolve(permsApi.request({ origins: [`${origin}/*`] }))
      .then((ok) => Boolean(ok))
      .catch(() => false);
  } catch {
    return Promise.resolve(false);
  }
}

/* ---------------- Error model ---------------- */

export class SpotifyError extends Error {
  constructor(code, message, { status = 0, retryAfterMs = 0 } = {}) {
    super(message);
    this.name = 'SpotifyError';
    this.code = code;
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

export function mapBackendError(status, errObj, retryAfterHeader = null) {
  const code = typeof errObj?.code === 'string' ? errObj.code : '';
  const msg = cleanText(errObj?.message, 200);
  const retrySec = Number(retryAfterHeader);
  const retryAfterMs = Number.isFinite(retrySec) && retrySec > 0 ? Math.min(300, retrySec) * 1000 : 0;

  switch (code) {
    case 'SPOTIFY_PREMIUM_REQUIRED':
      return new SpotifyError('premium_required', msg || 'Spotify Premium is required for playback control.', { status: 403 });
    case 'SPOTIFY_NO_ACTIVE_DEVICE':
      return new SpotifyError('no_active_device', msg || 'No active Spotify Connect device. Open Spotify on a device first.', { status: 404 });
    case 'SPOTIFY_APP_NOT_CONFIGURED':
      return new SpotifyError('config_incomplete', msg || 'Configure your Spotify Developer app Client ID and Client Secret in Settings → Spotify.', { status: 412 });
    case 'SPOTIFY_CREDENTIALS_INVALID':
      return new SpotifyError('credentials_invalid', msg || 'Spotify rejected the configured Client ID or Client Secret.', { status: 400 });
    case 'RATE_LIMITED':
      return new SpotifyError('rate_limited', msg || 'Rate limit reached. Please wait before retrying.', { status: 429, retryAfterMs: retryAfterMs || 10_000 });
    case 'SPOTIFY_FORBIDDEN':
      return new SpotifyError('forbidden', msg || 'Access denied by Spotify or backend policy.', { status: 403 });
    case 'SPOTIFY_SESSION_EXPIRED':
    case 'UNAUTHORIZED':
      return new SpotifyError('reconnect_required', msg || 'Your Spotify session expired. Please reconnect.', { status: 401 });
    case 'SESSION_ROTATION_CONFLICT':
    case 'REFRESH_IN_PROGRESS':
      return new SpotifyError('retry_later', msg || 'Session is updating. Please retry shortly.', { status: status || 409, retryAfterMs: retryAfterMs || 1000 });
    case 'NOT_FOUND':
      return new SpotifyError('not_found', msg || 'Requested resource was not found.', { status: 404 });
    case 'INVALID_REQUEST':
      return new SpotifyError('invalid_request', msg || 'Invalid request parameters.', { status: 400 });
    case 'UPSTREAM_UNAVAILABLE':
    case 'INTERNAL_ERROR':
      return new SpotifyError('upstream_error', `Backend error (${status || 500}): ${msg || 'Spotify service is temporarily unavailable. Check backend logs or confirm migration 015_spotify_byosa.sql is applied.'}`, { status: status || 502 });
    default:
      if (status === 401) return new SpotifyError('reconnect_required', msg ? `HTTP 401: ${msg}` : 'HTTP 401: Unauthorized — please reconnect Spotify or check your installation identity.', { status });
      if (status === 429) return new SpotifyError('rate_limited', msg ? `HTTP 429: ${msg}` : 'HTTP 429: Rate limit reached.', { status, retryAfterMs: retryAfterMs || 10_000 });
      if (status === 403) return new SpotifyError('forbidden', msg ? `HTTP 403: ${msg}` : 'HTTP 403: Access forbidden by backend policy or CORS origin.', { status });
      if (status >= 500) {
        return new SpotifyError('upstream_error', `HTTP ${status}: ${msg || 'Backend server error. If this is a staging backend, confirm migration 015_spotify_byosa.sql and server environment variables are configured.'}`, { status });
      }
      if (status === 404) {
        return new SpotifyError('not_found', `HTTP 404: ${msg || 'Backend endpoint not found. Check your SmartTabs Service URL.'}`, { status });
      }
      return new SpotifyError('upstream_error', msg ? `${status ? `HTTP ${status}: ` : ''}${msg}` : `Could not reach SmartTabs Spotify service${status ? ` (HTTP ${status})` : ''}.`, { status });
  }
}

/* ---------------- State, cache & listeners ---------------- */

const cache = new Map(); // key -> { at, ttl, value }
let cacheScope = '';
let rateLimitedUntil = 0;
let refreshInFlight = null;
let authEpoch = 0; // E-10: monotonic generation counter invalidating stale in-flight refreshes & pairing polls
let authListeners = new Set();
const epochWaiters = new Set(); // H13-01: cancellable poll-wait callbacks woken immediately on authEpoch bump
let sessionWriteChain = Promise.resolve(); // H13-02: intra-tab FIFO queue strictly for spotify:session storage writes

function bumpAuthEpoch() {
  authEpoch += 1;
  for (const wake of epochWaiters) {
    try { wake(); } catch { /* ignore waiter errors */ }
  }
  epochWaiters.clear();
  return authEpoch;
}

function waitForPoll(ms, callerEpoch) {
  if (ms <= 0 || callerEpoch !== authEpoch) return Promise.resolve();
  return new Promise((resolve) => {
    let settled = false;
    let timer = 0;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      epochWaiters.delete(finish);
      resolve();
    };
    epochWaiters.add(finish);
    timer = setTimeout(finish, ms);
    if (callerEpoch !== authEpoch) finish();
  });
}

function enqueueSessionWrite(fn) {
  const next = sessionWriteChain.then(fn, fn);
  sessionWriteChain = next.catch(() => {});
  return next;
}

// E-10: Synchronize disconnect/clear across tabs when Chrome storage changes
try {
  if (typeof globalThis.chrome !== 'undefined' && globalThis.chrome.storage?.onChanged) {
    globalThis.chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes?.[SPOTIFY_SESSION_KEY]) return;
      const next = changes[SPOTIFY_SESSION_KEY].newValue;
      if (!next || !next.sessionToken || next.status === 'disconnected' || next.status === 'reconnect_required') {
        bumpAuthEpoch();
        clearSpotifyCache();
        notifyAuthChange();
      }
    });
  }
} catch { /* ignore outside Chrome extension context */ }

/** Test helper exposing cross-tab disconnect epoch bump cleanly without touching storage internals. */
export function notifyExternalDisconnect() {
  bumpAuthEpoch();
  clearSpotifyCache();
  notifyAuthChange();
}

export function onSpotifyAuthChange(fn) {
  authListeners.add(fn);
  return () => authListeners.delete(fn);
}

function notifyAuthChange() {
  for (const fn of authListeners) {
    try { fn(); } catch { /* ignore listener errors */ }
  }
}

export function clearSpotifyCache() {
  cache.clear();
  rateLimitedUntil = 0;
}

function ensureCacheScope(sess) {
  const nextScope = `${sess?.backendUrl || ''}|${sess?.displayName || ''}|${sess?.product || ''}|${sess?.sessionExpiresAt || ''}`;
  if (nextScope !== cacheScope) {
    cache.clear();
    cacheScope = nextScope;
  }
}

function getCached(key, ttl) {
  const hit = cache.get(key);
  if (!hit) return undefined;
  if (Date.now() - hit.at >= ttl) { cache.delete(key); return undefined; }
  return hit.value;
}

function setCached(key, value, ttl) {
  cache.set(key, { at: Date.now(), ttl, value });
  if (cache.size > 60) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }
}

function getStore(deps) {
  return deps?.store || store;
}

/** Load minimal opaque SmartTabs session metadata (never holds Spotify tokens). */
export async function getSpotifySession(deps = {}) {
  const st = getStore(deps);
  const got = await st.get(SPOTIFY_SESSION_KEY);
  const raw = got?.[SPOTIFY_SESSION_KEY];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  return {
    backendUrl: typeof raw.backendUrl === 'string' ? raw.backendUrl : '',
    sessionToken: typeof raw.sessionToken === 'string' ? raw.sessionToken : '',
    sessionExpiresAt: typeof raw.sessionExpiresAt === 'string' ? raw.sessionExpiresAt : '',
    displayName: typeof raw.displayName === 'string' ? cleanText(raw.displayName, 80) : '',
    product: typeof raw.product === 'string' ? cleanText(raw.product, 24) : '',
    status: typeof raw.status === 'string' ? raw.status : '',
    identityRegistered: Boolean(raw.identityRegistered),
    lastError: typeof raw.lastError === 'string' ? cleanText(raw.lastError, 180) : '',
  };
}

async function saveSpotifySession(next, deps = {}, { expectedEpoch = null } = {}) {
  const st = getStore(deps);
  const safe = {
    backendUrl: typeof next.backendUrl === 'string' ? next.backendUrl : '',
    sessionToken: typeof next.sessionToken === 'string' ? next.sessionToken : '',
    sessionExpiresAt: typeof next.sessionExpiresAt === 'string' ? next.sessionExpiresAt : '',
    displayName: cleanText(next.displayName || '', 80),
    product: cleanText(next.product || '', 24),
    status: cleanText(next.status || '', 32),
    identityRegistered: Boolean(next.identityRegistered),
    lastError: cleanText(next.lastError || '', 180),
  };
  return enqueueSessionWrite(async () => {
    if (expectedEpoch !== null && expectedEpoch !== authEpoch) {
      throw new SpotifyError('reconnect_required', 'Session state changed before saving.');
    }
    await st.set({ [SPOTIFY_SESSION_KEY]: safe });
    // Ensure retired legacy direct-PKCE key is purged if encountered
    await st.remove(LEGACY_SPOTIFY_AUTH_KEY).catch?.(() => {});
    if (expectedEpoch !== null && expectedEpoch !== authEpoch) {
      throw new SpotifyError('reconnect_required', 'Session state changed while saving.');
    }
    ensureCacheScope(safe);
    notifyAuthChange();
    return safe;
  });
}

export async function setSpotifyBackendUrl(url, deps = {}) {
  const cur = await getSpotifySession(deps);
  const trimmed = String(url || '').trim();
  const normalized = trimmed ? normalizeBackendUrl(trimmed) : '';
  if (normalized !== cur.backendUrl) {
    const writeEpoch = bumpAuthEpoch();
    clearSpotifyCache();
    return saveSpotifySession({
      backendUrl: normalized,
      status: normalized ? 'disconnected' : 'not_configured',
    }, deps, { expectedEpoch: writeEpoch });
  }
  return cur;
}

/** Return non-secret connection status for UI badges and Settings. */
export async function getSpotifyConnectionInfo(deps = {}) {
  const sess = await getSpotifySession(deps);
  const idStatus = await getStoredIdentityStatus(deps).catch(() => ({ state: 'missing' }));

  if (!sess.backendUrl) {
    return { state: 'not_configured', label: 'Backend URL missing', backendUrl: '', displayName: '', product: '', error: '' };
  }
  if (idStatus.state === 'key_missing' || idStatus.state === 'corrupted') {
    return {
      state: 'identity_key_lost',
      label: 'Identity key lost',
      backendUrl: sess.backendUrl,
      displayName: sess.displayName,
      product: sess.product,
      error: 'Installation signing key is missing or corrupted. Explicit recovery is required — key will not be regenerated silently.',
    };
  }
  if (sess.status === 'reconnect_required') {
    return { state: 'reconnect_required', label: 'Reconnect required', backendUrl: sess.backendUrl, displayName: sess.displayName, product: sess.product, error: sess.lastError };
  }
  if (!sess.sessionToken) {
    return { state: 'disconnected', label: 'Not connected', backendUrl: sess.backendUrl, displayName: '', product: '', error: sess.lastError };
  }
  const expMs = Date.parse(sess.sessionExpiresAt);
  if (!Number.isFinite(expMs) || expMs <= Date.now()) {
    return { state: 'reconnect_required', label: 'Session expired', backendUrl: sess.backendUrl, displayName: sess.displayName, product: sess.product, error: 'Your SmartTabs session expired. Please reconnect.' };
  }
  return {
    state: 'connected',
    label: 'Connected',
    backendUrl: sess.backendUrl,
    displayName: sess.displayName,
    product: sess.product,
    error: '',
  };
}

/* ---------------- Session rotation & PoP v3 proxy transport ---------------- */

function mapIdentityError(err) {
  if (err?.code === 'IDENTITY_KEY_MISSING' || err?.code === 'IDENTITY_KEY_CORRUPTED') {
    return new SpotifyError('identity_key_lost', 'Installation signing key is missing or corrupted. Explicit recovery is required.');
  }
  return new SpotifyError('upstream_error', err?.message || 'Could not sign proof-of-possession request.');
}

async function refreshSessionSingleFlight(deps = {}) {
  const callerEpoch = authEpoch;
  if (refreshInFlight && refreshInFlight.epoch === callerEpoch) {
    return refreshInFlight.promise;
  }
  const promise = (async () => {
    const sess = await getSpotifySession(deps);
    if (callerEpoch !== authEpoch) {
      throw new SpotifyError('reconnect_required', 'Session was disconnected.');
    }
    if (!sess.backendUrl || !sess.sessionToken) {
      throw new SpotifyError('reconnect_required', 'Not connected to Spotify.');
    }
    let res;
    try {
      res = await fetchWithPop({
        apiBase: sess.backendUrl,
        path: '/api/v1/spotify/session/refresh',
        method: 'POST',
        purpose: 'session_refresh',
        sessionToken: sess.sessionToken,
      }, deps);
    } catch (err) {
      if (callerEpoch !== authEpoch) {
        throw new SpotifyError('reconnect_required', 'Session was disconnected.');
      }
      if (err instanceof IdentityError) throw mapIdentityError(err);
      throw new SpotifyError('upstream_error', 'Could not reach SmartTabs backend to refresh session.');
    }

    // E-10: Discard stale refresh response immediately if disconnect/reconnect occurred while in flight
    if (callerEpoch !== authEpoch) {
      throw new SpotifyError('reconnect_required', 'Session changed while refreshing.');
    }

    const json = await res.json().catch(() => null);
    if (callerEpoch !== authEpoch) {
      throw new SpotifyError('reconnect_required', 'Session changed while refreshing.');
    }

    if (res.status === 409) {
      // Another tab rotated the session inside the 10s grace window — reload fresh token from storage!
      const latest = await getSpotifySession(deps);
      if (callerEpoch !== authEpoch) {
        throw new SpotifyError('reconnect_required', 'Session changed while refreshing.');
      }
      if (latest.sessionToken && latest.sessionToken !== sess.sessionToken) {
        return latest;
      }
      throw mapBackendError(409, json?.error, res.headers?.get?.('retry-after'));
    }
    if (!res.ok || !json?.success || !json?.data?.session_token) {
      const mapped = mapBackendError(res.status, json?.error, res.headers?.get?.('retry-after'));
      if (mapped.code === 'reconnect_required' && callerEpoch === authEpoch) {
        const writeEpoch = bumpAuthEpoch();
        clearSpotifyCache();
        await saveSpotifySession({ ...sess, sessionToken: '', status: 'reconnect_required', lastError: mapped.message }, deps, { expectedEpoch: writeEpoch }).catch(() => {});
      }
      throw mapped;
    }

    if (callerEpoch !== authEpoch) {
      throw new SpotifyError('reconnect_required', 'Session changed while refreshing.');
    }

    return saveSpotifySession({
      ...sess,
      sessionToken: json.data.session_token,
      sessionExpiresAt: json.data.session_expires_at,
      displayName: json.data.profile?.display_name ?? sess.displayName,
      product: json.data.profile?.product ?? sess.product,
      status: 'connected',
      lastError: '',
    }, deps, { expectedEpoch: callerEpoch });
  })();

  const entry = { epoch: callerEpoch, promise };
  refreshInFlight = entry;
  try {
    return await promise;
  } finally {
    if (refreshInFlight === entry) refreshInFlight = null;
  }
}

/**
 * Execute a PoP v3-signed request strictly against the SmartTabs backend proxy.
 * Zero bearer-only fallback. Never calls api.spotify.com directly.
 *
 * QA-01 recovery policy:
 * - Preserves exact method, canonical path, query string, and serialized body for a single retry.
 * - On HTTP 401 (`UNAUTHORIZED`), checks for a cross-tab rotated session first; otherwise performs
 *   at most ONE single-flight refresh and retries ONCE with a fresh PoP v3 challenge & signature.
 * - Never refreshes recursively; never retries on 403, 429, 5xx, or SPOTIFY_SESSION_EXPIRED.
 */
export async function proxyRequest(path, { method = 'GET', body = null, purpose = 'spotify_api' } = {}, deps = {}) {
  if (Date.now() < rateLimitedUntil) {
    const secs = Math.max(1, Math.ceil((rateLimitedUntil - Date.now()) / 1000));
    throw new SpotifyError('rate_limited', `Rate limited. Try again in ${secs}s.`, { status: 429, retryAfterMs: rateLimitedUntil - Date.now() });
  }

  let sess = await getSpotifySession(deps);
  if (!sess.backendUrl) throw new SpotifyError('not_configured', 'Configure the SmartTabs backend URL in Settings → Spotify.');
  if (!sess.sessionToken) throw new SpotifyError('reconnect_required', 'Connect Spotify in Settings → Spotify.');

  const expMs = Date.parse(sess.sessionExpiresAt);
  if (!Number.isFinite(expMs) || expMs <= Date.now()) {
    const writeEpoch = bumpAuthEpoch();
    clearSpotifyCache();
    await saveSpotifySession({ ...sess, sessionToken: '', status: 'reconnect_required', lastError: 'Session expired. Please reconnect.' }, deps, { expectedEpoch: writeEpoch }).catch(() => {});
    throw new SpotifyError('reconnect_required', 'Your SmartTabs session expired. Please reconnect.');
  }

  // Serialize body once so a single retry sends the exact byte-for-byte payload
  const rawBody = body == null ? null : (typeof body === 'string' ? body : JSON.stringify(body));
  const reqEpoch = authEpoch;
  let refreshAttempted = false;

  // Proactive rotation when within 5 minutes of session expiry
  if (expMs - Date.now() < REFRESH_BUFFER_MS && purpose !== 'session_refresh' && purpose !== 'disconnect') {
    refreshAttempted = true;
    try { sess = await refreshSessionSingleFlight(deps); } catch { /* fall through and let request decide */ }
    if (reqEpoch !== authEpoch) {
      throw new SpotifyError('reconnect_required', 'Session was disconnected.');
    }
  }

  const run = async (token) => {
    try {
      return await fetchWithPop({
        apiBase: sess.backendUrl,
        path,
        method,
        body: rawBody,
        purpose,
        sessionToken: token,
      }, deps);
    } catch (err) {
      if (err instanceof IdentityError) throw mapIdentityError(err);
      throw new SpotifyError('upstream_error', 'Could not reach SmartTabs backend.');
    }
  };

  let res = await run(sess.sessionToken);

  if (reqEpoch !== authEpoch) {
    throw new SpotifyError('reconnect_required', 'Session was disconnected.');
  }

  if (res.status === 401 && purpose === 'spotify_api') {
    const firstErrJson = await res.clone().json().catch(() => null);
    const errCode = firstErrJson?.error?.code || '';

    // Do not waste a SmartTabs session refresh when Spotify itself revoked authorization
    if (errCode !== 'SPOTIFY_SESSION_EXPIRED') {
      const latest = await getSpotifySession(deps);
      if (reqEpoch !== authEpoch) {
        throw new SpotifyError('reconnect_required', 'Session was disconnected.');
      }
      if (latest.sessionToken && latest.sessionToken !== sess.sessionToken) {
        // Cross-tab or concurrent refresh already rotated the token -> retry once with fresh PoP v3
        sess = latest;
        res = await run(sess.sessionToken);
      } else if (!refreshAttempted) {
        refreshAttempted = true;
        // Single-flight refresh (throws mapped error & updates reconnect_required on failure)
        sess = await refreshSessionSingleFlight(deps);
        if (reqEpoch !== authEpoch) {
          throw new SpotifyError('reconnect_required', 'Session was disconnected.');
        }
        // Retry original request at most once using a brand-new PoP v3 challenge & signature
        res = await run(sess.sessionToken);
      }
    }
  }

  if (reqEpoch !== authEpoch) {
    throw new SpotifyError('reconnect_required', 'Session was disconnected.');
  }

  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.success) {
    const mapped = mapBackendError(res.status, json?.error, res.headers?.get?.('retry-after'));
    if (mapped.code === 'rate_limited' && mapped.retryAfterMs > 0) {
      rateLimitedUntil = Date.now() + mapped.retryAfterMs;
    }
    if (mapped.code === 'reconnect_required' && reqEpoch === authEpoch) {
      const writeEpoch = bumpAuthEpoch();
      clearSpotifyCache();
      await saveSpotifySession({ ...sess, sessionToken: '', status: 'reconnect_required', lastError: mapped.message }, deps, { expectedEpoch: writeEpoch }).catch(() => {});
    }
    throw mapped;
  }

  return json.data;
}

/* ---------------- Connect, identity registration/switch & disconnect ---------------- */

async function ensureBackendIdentityBound(backendUrl, sessionToken, deps = {}, assertEpoch = null) {
  assertEpoch?.();
  const pub = await exportPublicIdentity(deps);
  assertEpoch?.();
  const fetchFn = deps.fetch || globalThis.fetch;

  const regRes = await fetchFn(`${backendUrl}/api/v1/install/register`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${sessionToken}`,
      'X-Install-Id': pub.install_id,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ public_key_jwk: pub.public_key_jwk }),
  });
  assertEpoch?.();

  if (regRes.status === 201 || regRes.status === 409) {
    return true; // Newly registered or already registered to this account
  }
  if (regRes.status === 403) {
    // Already bound to another Spotify account on this install -> explicit dual-proof switch
    const swRes = await fetchWithPop({
      apiBase: backendUrl,
      path: '/api/v1/install/switch-account',
      method: 'POST',
      purpose: 'switch_account',
      sessionToken,
    }, deps);
    assertEpoch?.();
    if (!swRes.ok) {
      const swJson = await swRes.json().catch(() => null);
      assertEpoch?.();
      throw mapBackendError(swRes.status, swJson?.error);
    }
    return true;
  }
  const regJson = await regRes.json().catch(() => null);
  assertEpoch?.();
  throw mapBackendError(regRes.status, regJson?.error);
}

/**
 * Hosted OAuth connect / reconnect flow:
 * 1. Requests connect-challenge (if registered) and calls POST /api/v1/spotify/connect.
 * 2. Opens hosted portal URL (validated against exact backend origin) in a new browser tab.
 * 3. Holds pairing_secret strictly in memory while polling GET /api/v1/spotify/connect/status.
 * 4. Stores ONLY opaque SmartTabs session token, then registers or dual-proof switches identity.
 *
 * EXT-AUD-01: Captures `callerEpoch = authEpoch` at entry and checks it across every async
 * boundary so a Disconnect, backend URL change, or cross-tab sign-out cancels stale polling
 * without binding identity or persisting an invalidated session.
 */
export async function connectSpotify(backendUrlInput = '', deps = {}) {
  const callerEpoch = authEpoch;
  const assertEpoch = () => {
    if (callerEpoch !== authEpoch) {
      throw new SpotifyError('reconnect_required', 'Spotify connection was cancelled because session state changed.');
    }
  };

  const cur = await getSpotifySession(deps);
  assertEpoch();
  const backendUrl = backendUrlInput ? normalizeBackendUrl(backendUrlInput) : cur.backendUrl;
  if (!backendUrl) {
    throw new SpotifyError('not_configured', 'Enter the SmartTabs backend URL first.');
  }

  let ident;
  try {
    ident = await ensureInstallIdentity({ allowCreate: true }, deps);
  } catch (err) {
    assertEpoch();
    throw mapIdentityError(err);
  }
  assertEpoch();

  let startRes;
  try {
    startRes = await connectWithPop({ apiBase: backendUrl }, deps);
  } catch (err) {
    assertEpoch();
    if (err instanceof IdentityError) throw mapIdentityError(err);
    throw new SpotifyError('upstream_error', 'Could not start Spotify connection.');
  }
  assertEpoch();
  const startJson = await startRes.json().catch(() => null);
  assertEpoch();
  if (!startRes.ok || !startJson?.success || !startJson?.data) {
    throw mapBackendError(startRes.status, startJson?.error);
  }

  const { transaction_id: txId, pairing_secret: pairingSecret, connect_url: connectUrl, expires_at: expiresAt } = startJson.data;
  if (!UUID_RE.test(txId || '') || !pairingSecret || !connectUrl) {
    throw new SpotifyError('upstream_error', 'Backend returned incomplete connection details.');
  }

  // Strictly verify hosted portal URL matches backend origin (anti-open-redirect)
  const portal = new URL(connectUrl);
  if (portal.origin !== backendUrl || portal.pathname !== '/connect') {
    throw new SpotifyError('upstream_error', 'Backend returned an invalid authorization portal URL.');
  }

  assertEpoch();
  const openPortal = deps.openUrl || ((url) => {
    if (globalThis.chrome?.tabs?.create) globalThis.chrome.tabs.create({ url });
    else if (typeof globalThis.open === 'function') globalThis.open(url, '_blank', 'noopener,noreferrer');
  });
  openPortal(portal.toString());

  // Poll status strictly via headers (pairing_secret stays in memory only — never in URL or storage)
  const fetchFn = deps.fetch || globalThis.fetch;
  const pollMs = deps.pollIntervalMs ?? POLL_INTERVAL_MS;
  const deadline = Math.min(Date.parse(expiresAt) || (Date.now() + 5 * 60_000), Date.now() + 5 * 60_000);

  while (Date.now() < deadline) {
    assertEpoch();
    if (pollMs > 0) await waitForPoll(pollMs, callerEpoch);
    assertEpoch();
    const stRes = await fetchFn(`${backendUrl}/api/v1/spotify/connect/status`, {
      method: 'GET',
      headers: {
        'X-Transaction-Id': txId,
        'X-Pairing-Secret': pairingSecret,
        'X-Install-Id': ident.installId,
      },
    });
    assertEpoch();
    const stJson = await stRes.json().catch(() => null);
    assertEpoch();
    if (!stRes.ok || !stJson?.success) {
      throw mapBackendError(stRes.status, stJson?.error);
    }
    if (stJson.data?.status === 'pending') continue;
    if (stJson.data?.status === 'completed' && stJson.data.session_token) {
      const token = stJson.data.session_token;
      await ensureBackendIdentityBound(backendUrl, token, deps, assertEpoch);
      assertEpoch();
      const writeEpoch = bumpAuthEpoch(); // E-10: invalidate any pre-reconnect in-flight refreshes
      clearSpotifyCache();
      return saveSpotifySession({
        backendUrl,
        sessionToken: token,
        sessionExpiresAt: stJson.data.session_expires_at,
        displayName: stJson.data.profile?.display_name || '',
        product: stJson.data.profile?.product || '',
        status: 'connected',
        identityRegistered: true,
        lastError: '',
      }, deps, { expectedEpoch: writeEpoch });
    }
    throw new SpotifyError('reconnect_required', 'Connection did not complete. Please try again.');
  }

  assertEpoch();
  throw new SpotifyError('reconnect_required', 'Connection timed out. Please try again.');
}

/** Disconnect server-side (best-effort) and clear local session while preserving installation key. */
export async function disconnectSpotify({ keepBackendUrl = true } = {}, deps = {}) {
  // E-10 / H13-01 / H13-02: Immediately advance epoch (cancelling active poll waits) and
  // serialize the authoritative disconnected write behind any in-flight session storage write.
  const discEpoch = bumpAuthEpoch();
  refreshInFlight = null;
  const sess = await getSpotifySession(deps);
  if (sess.backendUrl && sess.sessionToken) {
    try {
      await fetchWithPop({
        apiBase: sess.backendUrl,
        path: '/api/v1/spotify/disconnect',
        method: 'DELETE',
        purpose: 'disconnect',
        sessionToken: sess.sessionToken,
      }, deps);
    } catch { /* always complete local cleanup */ }
  }
  clearSpotifyCache();
  if (keepBackendUrl && sess.backendUrl) {
    await saveSpotifySession(
      { backendUrl: sess.backendUrl, status: 'disconnected', identityRegistered: sess.identityRegistered },
      deps,
      { expectedEpoch: discEpoch }
    ).catch(() => {});
  } else {
    const st = getStore(deps);
    await enqueueSessionWrite(async () => {
      if (discEpoch !== authEpoch) return;
      await st.remove(LEGACY_SPOTIFY_AUTH_KEY).catch?.(() => {});
      await st.remove(SPOTIFY_SESSION_KEY);
      if (discEpoch !== authEpoch) return;
      cacheScope = '';
      notifyAuthChange();
    });
  }
}

/* ---------------- Data normalizers (defense-in-depth on untrusted proxy output) ---------------- */

const normTrack = (t) => (!t || typeof t !== 'object' ? null : {
  id: String(t.id || ''),
  name: cleanText(t.name, 140),
  artists: Array.isArray(t.artists) ? t.artists.map((a) => cleanText(a, 80)).filter(Boolean).join(', ') : '',
  album: cleanText(t.album_name, 140),
  image: safeSpotifyImageUrl(t.album_image_url),
  durationMs: Number(t.duration_ms) || 0,
  url: safeSpotifyUrl(t.external_url),
  uri: safeSpotifyUrl(t.uri),
});

const normAlbum = (a) => (!a || typeof a !== 'object' ? null : {
  id: String(a.id || ''),
  name: cleanText(a.name, 140),
  artists: Array.isArray(a.artists) ? a.artists.map((x) => cleanText(x, 80)).filter(Boolean).join(', ') : '',
  image: safeSpotifyImageUrl(a.image_url),
  totalTracks: Number.isFinite(a.total_tracks) ? a.total_tracks : null,
  url: safeSpotifyUrl(a.external_url),
  uri: safeSpotifyUrl(a.uri),
});

const normPlaylist = (p) => (!p || typeof p !== 'object' ? null : {
  id: String(p.id || ''),
  name: cleanText(p.name, 140),
  owner: cleanText(p.owner_name, 80),
  image: safeSpotifyImageUrl(p.image_url),
  trackCount: Number.isFinite(p.total_tracks) ? p.total_tracks : null,
  url: safeSpotifyUrl(p.external_url),
  uri: safeSpotifyUrl(p.uri),
});

const normArtist = (a) => (!a || typeof a !== 'object' ? null : {
  id: String(a.id || ''),
  name: cleanText(a.name, 120),
  image: safeSpotifyImageUrl(a.image_url),
  url: safeSpotifyUrl(a.external_url),
  uri: safeSpotifyUrl(a.uri),
});

/* ---------------- Public Spotify API proxy methods ---------------- */

export async function getPlaybackState({ force = false } = {}, deps = {}) {
  const key = 'playback';
  if (!force) {
    const hit = getCached(key, SPOTIFY_CACHE_TTLS.playback);
    if (hit !== undefined) return hit;
  }
  const data = await proxyRequest('/api/v1/spotify/player', { method: 'GET' }, deps);
  if (!data?.is_active || !data?.item) {
    setCached(key, null, SPOTIFY_CACHE_TTLS.playback);
    return null;
  }
  const track = normTrack(data.item);
  if (!track) return null;
  const pb = {
    isPlaying: Boolean(data.is_playing),
    progressMs: Number(data.progress_ms) || 0,
    durationMs: track.durationMs,
    timestamp: Date.now(),
    device: data.device ? {
      id: data.device.id || null,
      name: cleanText(data.device.name, 80),
      type: cleanText(data.device.type, 40),
      volumePercent: data.device.supports_volume !== false && typeof data.device.volume_percent === 'number'
        ? data.device.volume_percent
        : null,
    } : null,
    track,
  };
  setCached(key, pb, SPOTIFY_CACHE_TTLS.playback);
  return pb;
}

const invalidatePlayback = () => cache.delete('playback');

export async function playPlayback(opts = {}, deps = {}) {
  const res = await proxyRequest('/api/v1/spotify/play', { method: 'POST', body: opts }, deps);
  invalidatePlayback();
  return res;
}
export async function pausePlayback(opts = {}, deps = {}) {
  const res = await proxyRequest('/api/v1/spotify/pause', { method: 'POST', body: opts }, deps);
  invalidatePlayback();
  return res;
}
export async function nextTrack(opts = {}, deps = {}) {
  const res = await proxyRequest('/api/v1/spotify/next', { method: 'POST', body: opts }, deps);
  invalidatePlayback();
  return res;
}
export async function previousTrack(opts = {}, deps = {}) {
  const res = await proxyRequest('/api/v1/spotify/previous', { method: 'POST', body: opts }, deps);
  invalidatePlayback();
  return res;
}
export async function setVolume(volumePercent, opts = {}, deps = {}) {
  const v = Math.min(100, Math.max(0, Math.round(Number(volumePercent) || 0)));
  const res = await proxyRequest('/api/v1/spotify/volume', { method: 'POST', body: { ...opts, volume_percent: v } }, deps);
  invalidatePlayback();
  return res;
}

export async function getRecentlyPlayed({ limit = 15, force = false } = {}, deps = {}) {
  const lim = Math.min(20, Math.max(1, Math.round(limit)));
  const key = `recent:${lim}`;
  if (!force) {
    const hit = getCached(key, SPOTIFY_CACHE_TTLS.recent);
    if (hit !== undefined) return hit;
  }
  const data = await proxyRequest(`/api/v1/spotify/recently-played?limit=${lim}`, { method: 'GET' }, deps);
  const items = (data?.items || []).map((row) => {
    const t = normTrack(row.track);
    if (!t) return null;
    const ts = Date.parse(row.played_at);
    return { ...t, playedAt: Number.isFinite(ts) ? ts : 0 };
  }).filter(Boolean);
  setCached(key, items, SPOTIFY_CACHE_TTLS.recent);
  return items;
}

export async function getPlaylists({ limit = 20, offset = 0, force = false } = {}, deps = {}) {
  const lim = Math.min(50, Math.max(1, Math.round(limit)));
  const off = Math.min(500, Math.max(0, Math.round(offset)));
  const key = `playlists:${lim}:${off}`;
  if (!force) {
    const hit = getCached(key, SPOTIFY_CACHE_TTLS.playlists);
    if (hit !== undefined) return hit;
  }
  const data = await proxyRequest(`/api/v1/spotify/playlists?limit=${lim}&offset=${off}`, { method: 'GET' }, deps);
  const out = { items: (data?.items || []).map(normPlaylist).filter(Boolean), total: Number(data?.total) || 0 };
  setCached(key, out, SPOTIFY_CACHE_TTLS.playlists);
  return out;
}

export async function getSavedTracks({ limit = 20, offset = 0, force = false } = {}, deps = {}) {
  const lim = Math.min(50, Math.max(1, Math.round(limit)));
  const off = Math.min(500, Math.max(0, Math.round(offset)));
  const key = `tracks:${lim}:${off}`;
  if (!force) {
    const hit = getCached(key, SPOTIFY_CACHE_TTLS.tracks);
    if (hit !== undefined) return hit;
  }
  const data = await proxyRequest(`/api/v1/spotify/library?type=tracks&limit=${lim}&offset=${off}`, { method: 'GET' }, deps);
  const out = { items: (data?.items || []).map(normTrack).filter(Boolean), total: Number(data?.total) || 0 };
  setCached(key, out, SPOTIFY_CACHE_TTLS.tracks);
  return out;
}

export async function getSavedAlbums({ limit = 20, offset = 0, force = false } = {}, deps = {}) {
  const lim = Math.min(50, Math.max(1, Math.round(limit)));
  const off = Math.min(500, Math.max(0, Math.round(offset)));
  const key = `albums:${lim}:${off}`;
  if (!force) {
    const hit = getCached(key, SPOTIFY_CACHE_TTLS.albums);
    if (hit !== undefined) return hit;
  }
  const data = await proxyRequest(`/api/v1/spotify/library?type=albums&limit=${lim}&offset=${off}`, { method: 'GET' }, deps);
  const out = { items: (data?.items || []).map(normAlbum).filter(Boolean), total: Number(data?.total) || 0 };
  setCached(key, out, SPOTIFY_CACHE_TTLS.albums);
  return out;
}

export async function searchSpotify(query, type = 'track', { force = false } = {}, deps = {}) {
  const q = String(query || '').trim().slice(0, 100);
  const t = ['track', 'artist', 'album', 'playlist'].includes(type) ? type : 'track';
  if (!q) return { type: t, items: [] };
  const key = `search:${t}:${q.toLowerCase()}`;
  if (!force) {
    const hit = getCached(key, SPOTIFY_CACHE_TTLS.search);
    if (hit !== undefined) return hit;
  }
  const qs = new URLSearchParams({ q, type: t }).toString();
  const data = await proxyRequest(`/api/v1/spotify/search?${qs}`, { method: 'GET' }, deps);
  const items = t === 'track' ? (data?.tracks || []).map(normTrack)
    : t === 'artist' ? (data?.artists || []).map(normArtist)
      : t === 'album' ? (data?.albums || []).map(normAlbum)
        : (data?.playlists || []).map(normPlaylist);
  const out = { type: t, items: items.filter(Boolean).slice(0, 10) };
  setCached(key, out, SPOTIFY_CACHE_TTLS.search);
  return out;
}

/* ---------------- BYOSA: Bring Your Own Spotify App ---------------- */

export const SPOTIFY_DASHBOARD_URL = 'https://developer.spotify.com/dashboard';
const BYOSA_CLIENT_ID_RE = /^[a-f0-9]{32}$/i;
const BYOSA_CLIENT_SECRET_RE = /^[A-Za-z0-9_-]{16,128}$/;

/** Canonical labels for all 10 distinct BYOSA & Spotify connection states. */
export const SPOTIFY_STATUS_LABELS = Object.freeze({
  not_configured: 'Spotify not configured',
  config_incomplete: 'Configuration incomplete',
  credentials_invalid: 'Credentials invalid',
  not_connected: 'Spotify account not connected',
  oauth_pending: 'OAuth authorization pending',
  connected: 'Connected successfully',
  session_expired: 'Session expired',
  reconnect_required: 'Reconnection required',
  backend_unavailable: 'Backend unavailable',
  rate_limited: 'Spotify API rate limited',
});

/** Derive the exact Redirect URI from a validated backend origin (never invents a URL). */
export function getSpotifyRedirectUri(backendUrl) {
  const origin = normalizeBackendUrl(backendUrl || '');
  return origin ? `${origin}/api/v1/spotify/callback` : '';
}

/** Validate BYOSA Client ID and Client Secret format locally before HTTPS submission. */
export function validateByosaCredentials(clientIdRaw, clientSecretRaw) {
  const clientId = String(clientIdRaw ?? '').trim();
  const clientSecret = String(clientSecretRaw ?? '').trim();
  if (!BYOSA_CLIENT_ID_RE.test(clientId)) {
    throw new SpotifyError('invalid_request', 'Client ID must be a 32-character hexadecimal string.');
  }
  if (!BYOSA_CLIENT_SECRET_RE.test(clientSecret)) {
    throw new SpotifyError('invalid_request', 'Client Secret must be 16–128 characters with no spaces.');
  }
  return { clientId: clientId.toLowerCase(), clientSecret };
}

async function resolveByosaBase(deps = {}) {
  if (deps.backendUrl !== undefined && String(deps.backendUrl || '').trim()) {
    const passed = normalizeBackendUrl(deps.backendUrl);
    if (passed) return passed;
  }
  const stored = await (deps.store || store).get('spotify:backendUrl');
  const raw = stored?.['spotify:backendUrl'] ?? '';
  const origin = normalizeBackendUrl(raw);
  if (!origin) {
    throw new SpotifyError('not_configured', 'Save your SmartTabs HTTPS backend URL first.');
  }
  return origin;
}

async function fetchByosaChallenge(apiBase, installId, purpose, httpMethod, requestPath, fetchFn) {
  let res;
  try {
    res = await fetchFn(`${apiBase}/api/v1/spotify/app-config/challenge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ install_id: installId, purpose, http_method: httpMethod, request_path: requestPath, query_string: '' }),
      cache: 'no-store',
    });
  } catch {
    throw new SpotifyError('backend_unavailable', `Network/CORS error reaching ${apiBase}. Check host permission and backend availability.`);
  }
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.success || !json?.data) {
    throw mapBackendError(res.status, json?.error, res.headers?.get?.('retry-after'));
  }
  return json.data;
}

async function signedByosaRequest(path, { method = 'GET', purpose, body = '' } = {}, deps = {}) {
  const fetchFn = deps.fetch || globalThis.fetch;
  const apiBase = await resolveByosaBase(deps);
  const ident = await ensureInstallIdentity({ allowCreate: true }, deps);
  const challenge = await fetchByosaChallenge(apiBase, ident.installId, purpose, method, path, fetchFn);
  const popHeaders = await (await import('./install-identity.js')).createPopV3Headers(
    {
      purpose,
      httpMethod: method,
      requestPath: path,
      queryString: '',
      rawBody: body,
      challenge,
    },
    deps
  );
  const headers = { ...popHeaders };
  if (body) headers['Content-Type'] = 'application/json';
  let res;
  try {
    res = await fetchFn(`${apiBase}${path}`, { method, headers, body: body || undefined, cache: 'no-store' });
  } catch {
    throw new SpotifyError('backend_unavailable', `Network/CORS error reaching ${apiBase}. Check host permission and backend availability.`);
  }
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.success) {
    throw mapBackendError(res.status, json?.error, res.headers?.get?.('retry-after'));
  }
  return json.data;
}

/**
 * Retrieve non-secret BYOSA configuration metadata from the backend.
 * Never receives or returns client_secret.
 */
export async function getSpotifyAppConfig(deps = {}) {
  const fetchFn = deps.fetch || globalThis.fetch;
  const apiBase = await resolveByosaBase(deps);
  const ident = await ensureInstallIdentity({ allowCreate: true }, deps);
  let res;
  try {
    res = await fetchFn(`${apiBase}/api/v1/spotify/app-config`, {
      method: 'GET',
      headers: { 'X-Install-Id': ident.installId },
      cache: 'no-store',
    });
  } catch {
    throw new SpotifyError('backend_unavailable', 'Could not reach the SmartTabs backend service.');
  }
  if (res.status === 401) {
    // Existing config requires PoP v3 ownership proof to read metadata
    return signedByosaRequest('/api/v1/spotify/app-config', { method: 'GET', purpose: 'app_config_read' }, deps);
  }
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.success) {
    throw mapBackendError(res.status, json?.error, res.headers?.get?.('retry-after'));
  }
  return json.data;
}

/**
 * Submit Client ID and Client Secret strictly over HTTPS to the backend.
 * - Never writes Client Secret to chrome.storage.local, localStorage, sessionStorage,
 *   IndexedDB, extension messages, URLs, backups, logs, or thrown error messages.
 */
export async function saveSpotifyAppConfig({ clientId, clientSecret }, deps = {}) {
  const clean = validateByosaCredentials(clientId, clientSecret);
  const fetchFn = deps.fetch || globalThis.fetch;
  const apiBase = await resolveByosaBase(deps);
  const ident = await ensureInstallIdentity({ allowCreate: true }, deps);
  const pub = await exportPublicIdentity(deps);
  const rawBody = JSON.stringify({
    install_id: ident.installId,
    client_id: clean.clientId,
    client_secret: clean.clientSecret,
    owner_public_key_jwk: pub.publicKeyJwk,
  });

  // First try TOFU creation; if backend responds 401 (already exists), retry cleanly with PoP v3
  let res;
  try {
    res = await fetchFn(`${apiBase}/api/v1/spotify/app-config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-Install-Id': ident.installId },
      body: rawBody,
      cache: 'no-store',
    });
  } catch {
    throw new SpotifyError('backend_unavailable', `Network/CORS error reaching ${apiBase}. Grant host permission and verify the backend URL.`);
  }
  if (res.status === 401) {
    return signedByosaRequest('/api/v1/spotify/app-config', { method: 'PUT', purpose: 'app_config_write', body: rawBody }, deps);
  }
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.success) {
    throw mapBackendError(res.status, json?.error, res.headers?.get?.('retry-after'));
  }
  return json.data;
}

/** Validate saved BYOSA credentials via backend client_credentials probe (never returns any token). */
export async function testSpotifyAppConfig(deps = {}) {
  return signedByosaRequest('/api/v1/spotify/app-config/test', { method: 'POST', purpose: 'app_config_test', body: '{}' }, deps);
}

/** Delete ONLY this installation's saved BYOSA credentials from the backend. */
export async function deleteSpotifyAppConfig(deps = {}) {
  return signedByosaRequest('/api/v1/spotify/app-config', { method: 'DELETE', purpose: 'app_config_delete' }, deps);
}
