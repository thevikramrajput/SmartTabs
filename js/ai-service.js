// Provider-independent AI service layer for DevTab Phase 6.
// - Disabled by default (opt-in via Settings -> AI).
// - Zero hardcoded API keys, zero fake responses, zero telemetry.
// - Credentials stored locally under 'ai:config' (excluded from exportBackup()).
//   NOTE: chrome.storage.local is NOT encrypted secret storage; see docs/AI_PRIVACY_AND_SECURITY.md.
import * as store from './store.js';

export const AI_CONFIG_KEY = 'ai:config';
export const AI_HISTORY_KEY = 'ai:history';
export const AI_TIMEOUT_MS = 25000;
export const AI_MAX_HISTORY = 40;

export const AI_PROVIDERS = {
  openai: {
    id: 'openai',
    label: 'OpenAI-compatible',
    defaultModel: 'gpt-4o-mini',
    defaultEndpoint: 'https://api.openai.com/v1/chat/completions',
    needsKey: true,
    docsUrl: 'https://platform.openai.com/api-keys',
  },
  gemini: {
    id: 'gemini',
    label: 'Google Gemini',
    defaultModel: 'gemini-2.0-flash',
    defaultEndpoint: 'https://generativelanguage.googleapis.com/v1beta',
    needsKey: true,
    docsUrl: 'https://aistudio.google.com/apikey',
  },
  custom: {
    id: 'custom',
    label: 'Custom HTTPS / Local',
    defaultModel: 'local-model',
    defaultEndpoint: '',
    needsKey: false,
    docsUrl: '',
  },
};

export function validateAiEndpoint(raw) {
  const s = String(raw || '').trim();
  if (!s) return { ok: false, reason: 'Endpoint URL is required.' };
  let u;
  try { u = new URL(s); } catch { return { ok: false, reason: 'Enter a valid URL.' }; }
  const isLoopback = u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]';
  if (u.protocol === 'https:') return { ok: true, url: u.href };
  if (u.protocol === 'http:' && isLoopback) return { ok: true, url: u.href };
  return { ok: false, reason: 'Endpoint must use https:// (or http://localhost for local models).' };
}

export function normalizeAiConfig(raw = {}) {
  const provider = Object.hasOwn(AI_PROVIDERS, raw?.provider) ? raw.provider : 'openai';
  const spec = AI_PROVIDERS[provider];
  const model = String(raw?.model || spec.defaultModel).trim().slice(0, 80) || spec.defaultModel;
  const endpointRaw = provider === 'custom' ? String(raw?.endpoint || '').trim() : spec.defaultEndpoint;
  const apiKey = typeof raw?.apiKey === 'string' ? raw.apiKey.trim().slice(0, 300) : '';
  return {
    provider,
    model,
    endpoint: endpointRaw,
    apiKey,
    usageTokens: Number.isFinite(raw?.usageTokens) ? Math.max(0, Math.floor(raw.usageTokens)) : 0,
    usageRequests: Number.isFinite(raw?.usageRequests) ? Math.max(0, Math.floor(raw.usageRequests)) : 0,
  };
}

export function isAiConfigured(cfg) {
  const c = normalizeAiConfig(cfg);
  const spec = AI_PROVIDERS[c.provider];
  if (c.provider === 'custom') return validateAiEndpoint(c.endpoint).ok;
  return !spec.needsKey || c.apiKey.length >= 8;
}

export async function loadAiConfig() {
  const got = await store.get(AI_CONFIG_KEY);
  return normalizeAiConfig(got[AI_CONFIG_KEY] || {});
}

export async function saveAiConfig(cfg) {
  const norm = normalizeAiConfig(cfg);
  await store.set({ [AI_CONFIG_KEY]: norm });
  return norm;
}

export async function clearAiConfig() {
  await store.remove(AI_CONFIG_KEY);
}

export async function loadAiHistory() {
  const got = await store.get(AI_HISTORY_KEY);
  return Array.isArray(got[AI_HISTORY_KEY]) ? got[AI_HISTORY_KEY].slice(-AI_MAX_HISTORY) : [];
}

export async function saveAiHistory(items) {
  const safe = (Array.isArray(items) ? items : [])
    .slice(-AI_MAX_HISTORY)
    .map((m) => ({
      role: m?.role === 'assistant' ? 'assistant' : 'user',
      text: String(m?.text || '').slice(0, 8000),
      at: Number.isFinite(m?.at) ? m.at : Date.now(),
    }));
  await store.set({ [AI_HISTORY_KEY]: safe });
  return safe;
}

export async function clearAiHistory() {
  await store.remove(AI_HISTORY_KEY);
}

const SYSTEM_PROMPT = [
  'You are DevTab Assistant, a concise developer and productivity helper inside a browser new-tab page.',
  'Never claim to have modified files, tasks, notes, or repositories directly.',
  'When suggesting a task to create, include a line formatted exactly as: TASK_DRAFT: <title> | <priority: low/med/high/none> | <due: YYYY-MM-DD or none>',
  'Keep responses focused, practical, and safe. Never output executable script tags or unsafe HTML.',
].join('\n');

/**
 * Send a chat request using the configured provider.
 * Throws descriptive errors for unconfigured provider, auth failures, rate limits,
 * timeouts, and cancellation. Never returns fake responses.
 */
export async function sendAiRequest({ config, messages, contextText = '', signal, timeoutMs = AI_TIMEOUT_MS, fetchImpl = fetch }) {
  const cfg = normalizeAiConfig(config);
  if (!isAiConfigured(cfg)) {
    const err = new Error('No AI provider is configured yet. Open Settings → AI to connect one.');
    err.code = 'UNCONFIGURED';
    throw err;
  }
  const ep = validateAiEndpoint(cfg.endpoint);
  if (!ep.ok) {
    const err = new Error(ep.reason);
    err.code = 'BAD_ENDPOINT';
    throw err;
  }

  const system = contextText ? `${SYSTEM_PROMPT}\n\nUser-approved local context:\n${contextText}` : SYSTEM_PROMPT;
  const cleanMsgs = (Array.isArray(messages) ? messages : [])
    .filter((m) => m && typeof m.text === 'string' && m.text.trim())
    .slice(-12)
    .map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.text.trim().slice(0, 6000) }));

  if (!cleanMsgs.length) {
    const err = new Error('Enter a prompt first.');
    err.code = 'EMPTY_PROMPT';
    throw err;
  }

  const ctrl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, timeoutMs);
  const onOuterAbort = () => ctrl.abort();
  signal?.addEventListener?.('abort', onOuterAbort, { once: true });

  try {
    let url = ep.url;
    let headers = { 'Content-Type': 'application/json' };
    let body;

    if (cfg.provider === 'gemini') {
      const base = ep.url.replace(/\/+$/, '');
      url = `${base}/models/${encodeURIComponent(cfg.model)}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`;
      body = {
        systemInstruction: { parts: [{ text: system }] },
        contents: cleanMsgs.map((m) => ({
          role: m.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: m.content }],
        })),
      };
    } else {
      // OpenAI Chat Completions compatible (also used by most local/custom endpoints)
      if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;
      body = {
        model: cfg.model,
        messages: [{ role: 'system', content: system }, ...cleanMsgs],
        temperature: 0.4,
      };
    }

    const res = await fetchImpl(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      credentials: 'omit',
      signal: ctrl.signal,
    });

    if (!res.ok) {
      let msg = `Provider returned ${res.status}.`;
      if (res.status === 401 || res.status === 403) msg = 'Authentication failed. Check your API key in Settings → AI.';
      else if (res.status === 429) msg = 'Rate limit reached. Wait a moment and try again.';
      const err = new Error(msg);
      err.status = res.status;
      err.code = res.status === 429 ? 'RATE_LIMIT' : (res.status === 401 || res.status === 403 ? 'AUTH' : 'HTTP_ERROR');
      throw err;
    }

    const data = await res.json();
    let text = '';
    let tokens = 0;

    if (cfg.provider === 'gemini') {
      text = data?.candidates?.[0]?.content?.parts?.map((p) => p?.text || '').join('').trim() || '';
      tokens = Number(data?.usageMetadata?.totalTokenCount) || 0;
    } else {
      text = data?.choices?.[0]?.message?.content?.trim() || '';
      tokens = Number(data?.usage?.total_tokens) || 0;
    }

    if (!text) {
      const err = new Error('The provider returned an empty response.');
      err.code = 'EMPTY_RESPONSE';
      throw err;
    }

    return { text, tokens, model: cfg.model, provider: cfg.provider };
  } catch (e) {
    if (e?.name === 'AbortError') {
      const err = new Error(timedOut ? 'AI request timed out. Try again.' : 'Request cancelled.');
      err.code = timedOut ? 'TIMEOUT' : 'CANCELLED';
      throw err;
    }
    throw e;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener?.('abort', onOuterAbort);
  }
}
