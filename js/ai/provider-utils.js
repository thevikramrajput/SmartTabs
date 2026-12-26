// Shared utilities for SmartTabs Phase 4.5B AI provider adapters.
// Zero hardcoded keys, zero logging of credentials, strict header & endpoint validation.

export const DEFAULT_AI_TIMEOUT_MS = 45_000;
export const AGENT_AI_TIMEOUT_MS = 60_000;
export const DEFAULT_AI_TEMPERATURE = 0.4;
export const MAX_FALLBACK_MODELS = 5;
export const MAX_FAILOVER_HOPS = 2;

const FAILOVER_HTTP_STATUSES = new Set([404, 429, 500, 502, 503, 504]);
const FAILOVER_ERROR_CODES = new Set(['MODEL_NOT_FOUND', 'RATE_LIMIT', 'PROVIDER_ERROR', 'TIMEOUT']);

export function isFailoverEligibleError(err) {
  if (!err) return false;
  if (err.code === 'AUTH' || err.code === 'CANCELLED' || err.code === 'BAD_ENDPOINT' || err.code === 'EMPTY_PROMPT' || err.code === 'BAD_REQUEST') {
    return false;
  }
  if (err.status === 401 || err.status === 403) return false;
  if (FAILOVER_ERROR_CODES.has(err.code)) return true;
  if (FAILOVER_HTTP_STATUSES.has(Number(err.status))) return true;
  return false;
}

export function buildModelAttemptOrder(primaryModel, fallbackModels = [], maxHops = MAX_FAILOVER_HOPS) {
  const out = [];
  const push = (m) => {
    const s = String(m || '').trim();
    if (!s || out.includes(s)) return;
    out.push(s);
  };
  push(primaryModel);
  for (const fb of Array.isArray(fallbackModels) ? fallbackModels : []) push(fb);
  return out.slice(0, 1 + Math.max(0, maxHops));
}

export class AiError extends Error {
  constructor(code, message, { status = 0, provider = '', detail = '' } = {}) {
    super(message);
    this.name = 'AiError';
    this.code = code;
    this.status = status;
    this.provider = provider;
    this.detail = detail;
  }
}

const RESERVED_HEADER_RE = /^(host|cookie|set-cookie|origin|referer|content-length|content-type|authorization|x-goog-api-key|transfer-encoding|connection|upgrade|te|trailer|keep-alive|proxy-.*|sec-.*)$/i;
const HEADER_NAME_RE = /^[A-Za-z0-9-]+$/;

/**
 * Filter user-supplied custom headers to prevent security-header override or CRLF injection.
 */
export function sanitizeCustomHeaders(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw)) {
    const name = String(k || '').trim();
    if (!name || !HEADER_NAME_RE.test(name) || RESERVED_HEADER_RE.test(name)) continue;
    const val = String(v ?? '').replace(/[\r\n\0]+/g, '').trim().slice(0, 240);
    if (!val) continue;
    out[name] = val;
    if (Object.keys(out).length >= 8) break;
  }
  return out;
}

function isLoopbackHost(hostname) {
  const h = String(hostname || '').toLowerCase();
  return h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h === '::1';
}

function isPrivateLanHost(hostname) {
  const h = String(hostname || '').toLowerCase();
  return (
    /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h) ||
    /^192\.168\.\d{1,3}\.\d{1,3}$/.test(h) ||
    /^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(h)
  );
}

/**
 * Validate AI endpoint URL.
 * - Remote hosts MUST use https://.
 * - Loopback hosts (localhost, 127.0.0.1, [::1]) may use http://.
 * - RFC1918 private LAN hosts require explicit `allowLocalNetwork: true`.
 */
export function validateAiEndpoint(raw, { allowLocalNetwork = false } = {}) {
  const s = String(raw || '').trim();
  if (!s) return { ok: false, reason: 'Endpoint URL is required.' };
  let u;
  try { u = new URL(s); } catch { return { ok: false, reason: 'Enter a valid URL.' }; }
  if (u.username || u.password) {
    return { ok: false, reason: 'Endpoint URL must not embed credentials.' };
  }
  if (u.protocol === 'https:') return { ok: true, url: u.href.replace(/\/+$/, ''), origin: u.origin };
  if (u.protocol === 'http:') {
    if (isLoopbackHost(u.hostname)) return { ok: true, url: u.href.replace(/\/+$/, ''), origin: u.origin };
    if (isPrivateLanHost(u.hostname) && allowLocalNetwork) {
      return { ok: true, url: u.href.replace(/\/+$/, ''), origin: u.origin };
    }
    return { ok: false, reason: 'Remote endpoints must use https:// (http:// is allowed for localhost or opted-in local LAN).' };
  }
  return { ok: false, reason: 'Endpoint URL must use https:// or http://localhost.' };
}

/**
 * Strip any accidental key material from error strings before surfacing to UI.
 */
export function scrubSecretFromMessage(msg, secret = '') {
  let s = String(msg || '').slice(0, 320);
  if (secret && secret.length >= 6) {
    s = s.split(secret).join('[REDACTED]');
  }
  s = s.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{6,}/gi, '$1 [REDACTED]');
  s = s.replace(/([?&]key=)[^&\s]+/gi, '$1[REDACTED]');
  return s;
}

/**
 * Map HTTP error status to a clean normalized AiError without echoing credentials.
 */
export function mapHttpError({ status, provider, apiKey = '', bodyText = '', localHint = '' }) {
  const safeBody = scrubSecretFromMessage(bodyText, apiKey);
  if (status === 401 || status === 403) {
    return new AiError('AUTH', 'Authentication failed. Check your API key in Settings → AI.', { status, provider });
  }
  if (status === 404) {
    return new AiError(
      'MODEL_NOT_FOUND',
      localHint || 'Model or endpoint not found. Check the model name and base URL.',
      { status, provider, detail: safeBody }
    );
  }
  if (status === 429) {
    return new AiError('RATE_LIMIT', 'Rate limit reached. Wait a moment before retrying.', { status, provider });
  }
  if (status >= 500) {
    return new AiError('PROVIDER_ERROR', `Provider server error (HTTP ${status}). Try again shortly.`, { status, provider });
  }
  return new AiError('HTTP_ERROR', `Provider returned HTTP ${status}.`, { status, provider, detail: safeBody });
}

export function createLinkedAbort(outerSignal, timeoutMs = DEFAULT_AI_TIMEOUT_MS) {
  const ctrl = new AbortController();
  let timedOut = false;
  if (outerSignal?.aborted) {
    ctrl.abort();
    return { signal: ctrl.signal, isTimedOut: () => false, cleanup: () => {} };
  }
  const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, timeoutMs);
  const onOuter = () => ctrl.abort();
  outerSignal?.addEventListener?.('abort', onOuter, { once: true });
  return {
    signal: ctrl.signal,
    isTimedOut: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      outerSignal?.removeEventListener?.('abort', onOuter);
    },
  };
}

/**
 * Consume an SSE (`data: ...`) stream safely, ignoring malformed lines and yielding parsed JSON payloads.
 */
export async function* parseSseStream(readableStream) {
  const reader = readableStream.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let completed = false;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) { completed = true; break; }
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const payload = trimmed.slice(5).trim();
        if (!payload || payload === '[DONE]') { completed = true; return; }
        try {
          yield JSON.parse(payload);
        } catch {
          // Ignore malformed SSE chunk without aborting stream
        }
      }
    }
    const tail = buffer.trim();
    if (tail.startsWith('data:')) {
      const payload = tail.slice(5).trim();
      if (payload && payload !== '[DONE]') {
        try { yield JSON.parse(payload); } catch { /* ignore */ }
      }
    }
  } finally {
    if (!completed) {
      try { reader.cancel?.().catch?.(() => {}); } catch { /* ignore */ }
    }
    reader.releaseLock?.();
  }
}

/**
 * Consume an NDJSON stream (used by Ollama `/api/chat`).
 */
export async function* parseNdjsonStream(readableStream) {
  const reader = readableStream.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          yield JSON.parse(trimmed);
        } catch {
          // Ignore malformed NDJSON chunk
        }
      }
    }
    const tail = buffer.trim();
    if (tail) {
      try { yield JSON.parse(tail); } catch { /* ignore */ }
    }
  } finally {
    reader.releaseLock?.();
  }
}
