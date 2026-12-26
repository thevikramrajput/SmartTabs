// Live model availability probe, non-chat model filter & Ollama setup guide helper.
// Security invariants:
// - Strictly zero console.*, zero innerHTML, zero persistent caching of keys/probes.
// - Bounded low-cost probe: max 8 candidate models, concurrency 2, 8000ms per-model timeout.
// - Immediate AbortController cancellation ("Stop check").
import { createProviderAdapter } from './provider-registry.js';
import { AiError } from './provider-utils.js';

export const MAX_PROBE_MODELS = 8;
export const PROBE_CONCURRENCY = 2;
export const PROBE_TIMEOUT_MS = 8_000;

export const NON_CHAT_MODEL_RE = /(-tts\b|-image\b|\bimagen\b|\bembedding\b|\baqa\b|\bveo\b|nano-banana|-audio\b|robotics|computer-use-preview|-live\b|whisper|dall-e|tts-1|text-embedding)/i;

const BUILTIN_FALLBACKS = Object.freeze({
  gemini: ['gemini-3.5-flash-lite', 'gemini-2.5-flash-lite', 'gemini-2.5-flash', 'gemini-flash-latest'],
  openai: ['gpt-4o-mini', 'gpt-4.1-mini', 'gpt-4o'],
  openrouter: ['openai/gpt-4o-mini', 'google/gemini-2.5-flash-lite', 'anthropic/claude-3.5-haiku'],
  ollama: [],
  lmstudio: [],
  custom: [],
});

export function isLikelyChatModel(modelId) {
  const s = String(modelId || '').trim();
  if (!s) return false;
  return !NON_CHAT_MODEL_RE.test(s);
}

export function filterChatModels(models, { includeNonChat = false } = {}) {
  const seen = new Set();
  const out = [];
  for (const raw of Array.isArray(models) ? models : []) {
    const id = String(raw || '').trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    if (!includeNonChat && !isLikelyChatModel(id)) continue;
    out.push(id);
  }
  return out;
}

/**
 * Suggest up to maxCount backup models for a provider, preferring models actually discovered.
 */
export function getRecommendedFallbacks(type, primaryModel = '', discoveredModels = [], maxCount = 4) {
  const primary = String(primaryModel || '').trim().toLowerCase();
  const chatDiscovered = filterChatModels(discoveredModels, { includeNonChat: false });
  const defaults = BUILTIN_FALLBACKS[String(type || 'openai')] || [];
  const out = [];
  const push = (id) => {
    const s = String(id || '').trim();
    if (!s || s.toLowerCase() === primary || out.includes(s) || out.length >= maxCount) return;
    out.push(s);
  };

  if (chatDiscovered.length > 0) {
    for (const d of defaults) {
      if (chatDiscovered.includes(d)) push(d);
    }
    for (const d of chatDiscovered) {
      if (/flash-lite|flash|mini|haiku|small/i.test(d)) push(d);
    }
    for (const d of chatDiscovered) push(d);
  } else {
    for (const d of defaults) push(d);
  }
  return out;
}

/**
 * Generate dynamic, copy-ready Ollama setup commands bound to this extension's exact ID.
 */
export function buildOllamaOriginsGuide(extensionId = '') {
  const cleanId = String(extensionId || globalThis.chrome?.runtime?.id || '<YOUR_EXTENSION_ID>')
    .replace(/[^a-zA-Z0-9_-]/g, '') || '<YOUR_EXTENSION_ID>';
  const origin = `chrome-extension://${cleanId}`;
  return {
    extensionId: cleanId,
    origin,
    winPersistentCmd: `[System.Environment]::SetEnvironmentVariable('OLLAMA_ORIGINS', '${origin}', 'User')`,
    winSessionCmd: `$env:OLLAMA_ORIGINS='${origin}'; ollama serve`,
    macCmd: `launchctl setenv OLLAMA_ORIGINS "${origin}"`,
    linuxCmd: `OLLAMA_ORIGINS="${origin}" ollama serve`,
    steps: [
      'Pull a tool-capable local model (e.g. `ollama pull qwen2.5:7b` or `ollama pull llama3.2`).',
      'Set OLLAMA_ORIGINS using the command below and fully quit & relaunch Ollama (tray icon → Quit).',
      'Click "Grant local access & Load models" to approve single-origin localhost access.',
    ],
  };
}

/**
 * Classify a single probe error into our 4 UI states.
 */
function classifyProbeError(err) {
  if (err?.code === 'TIMEOUT') {
    return { status: 'timeout', reason: 'Timed out' };
  }
  if (err?.code === 'RATE_LIMIT' || err?.status === 429) {
    return { status: 'rate_limited', reason: 'Rate-limited (429)' };
  }
  if (err?.code === 'CANCELLED') {
    return { status: 'cancelled', reason: 'Cancelled' };
  }
  const shortMsg = err?.code === 'MODEL_NOT_FOUND' || err?.status === 404
    ? '404 not found'
    : (err?.code === 'AUTH' ? 'Auth rejected' : String(err?.message || 'Unavailable').slice(0, 80));
  return { status: 'unavailable', reason: shortMsg };
}

/**
 * Run a bounded, low-cost live probe across up to maxModels prioritized chat models.
 */
export async function probeAvailableModels({
  providerConfig,
  models = [],
  fetchImpl = globalThis.fetch,
  signal,
  maxModels = MAX_PROBE_MODELS,
  concurrency = PROBE_CONCURRENCY,
  timeoutMs = PROBE_TIMEOUT_MS,
  onProgress = () => {},
} = {}) {
  const cap = Math.max(1, Math.min(MAX_PROBE_MODELS, maxModels));
  const conc = Math.max(1, Math.min(PROBE_CONCURRENCY, concurrency));
  const candidates = [];
  const addCandidate = (id) => {
    const s = String(id || '').trim();
    if (!s || candidates.includes(s) || candidates.length >= cap) return;
    candidates.push(s);
  };

  addCandidate(providerConfig?.model);
  for (const fb of Array.isArray(providerConfig?.fallbackModels) ? providerConfig.fallbackModels : []) {
    addCandidate(fb);
  }
  for (const m of filterChatModels(models, { includeNonChat: false })) {
    addCandidate(m);
  }

  const results = [];
  if (!candidates.length) return results;

  const adapter = createProviderAdapter(providerConfig, { fetchImpl });
  let cursor = 0;

  async function worker() {
    while (cursor < candidates.length) {
      if (signal?.aborted) return;
      const modelId = candidates[cursor++];
      if (!isLikelyChatModel(modelId)) {
        const entry = { model: modelId, status: 'unavailable', latencyMs: 0, reason: 'Not chat-capable' };
        results.push(entry);
        try { onProgress(entry, [...results], candidates.length); } catch { /* ignore */ }
        continue;
      }
      const t0 = Date.now();
      let entry;
      try {
        await adapter.sendMessage({
          messages: [{ role: 'user', text: 'ok' }],
          model: modelId,
          stream: false,
          maxTokens: 1,
          timeoutMs,
          signal,
        });
        entry = { model: modelId, status: 'working', latencyMs: Math.max(1, Date.now() - t0), reason: '' };
      } catch (err) {
        if (signal?.aborted) return;
        const c = classifyProbeError(err instanceof AiError ? err : { message: err?.message });
        entry = { model: modelId, status: c.status, latencyMs: Math.max(1, Date.now() - t0), reason: c.reason };
      }
      results.push(entry);
      try { onProgress(entry, [...results], candidates.length); } catch { /* ignore */ }
    }
  }

  const workers = [];
  for (let i = 0; i < Math.min(conc, candidates.length); i++) workers.push(worker());
  await Promise.all(workers);
  return results;
}

/**
 * Select the fastest working model as primary and up to 4 next-fastest as fallbackModels.
 */
export function pickBestPrimaryAndBackups(results, maxBackups = 4) {
  const working = (Array.isArray(results) ? results : [])
    .filter((r) => r && r.status === 'working' && r.model)
    .sort((a, b) => (a.latencyMs || 99999) - (b.latencyMs || 99999));
  if (!working.length) return null;
  return {
    primary: working[0].model,
    fallbackModels: working.slice(1, 1 + maxBackups).map((r) => r.model),
    workingCount: working.length,
  };
}
