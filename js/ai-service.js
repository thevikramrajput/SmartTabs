// Provider-independent AI service layer for SmartTabs (Phase 4.5B).
// - Disabled by default (opt-in via Settings -> AI or Side Panel).
// - Delegates provider logic to modular adapters under js/ai/.
// - Zero hardcoded API keys, zero fake responses, zero telemetry, zero background LLM calls.
// - Credentials stored locally in chrome.storage.local ('ai:providers' / legacy 'ai:config'),
//   strictly excluded from exportBackup(). NOTE: chrome.storage.local is NOT encrypted against
//   someone with access to the browser profile.
// - Spotify is permanently isolated from SmartTabs AI.
import * as store from './store.js';
import { PROVIDER_PRESETS, createProviderAdapter } from './ai/provider-registry.js';
import { decryptApiKey, encryptApiKey, isEncryptedKeyEnvelope } from './ai/key-vault.js';
import {
  AiError,
  DEFAULT_AI_TIMEOUT_MS,
  sanitizeCustomHeaders,
  validateAiEndpoint as coreValidateAiEndpoint,
} from './ai/provider-utils.js';

export const AI_CONFIG_KEY = 'ai:config';
export const AI_PROVIDERS_KEY = 'ai:providers';
export const AI_ACTIVE_PROVIDER_KEY = 'ai:activeProviderId';
export const AI_HISTORY_KEY = 'ai:history';
export const AI_THREADS_KEY = 'ai:threads';
export const AI_RECENT_MODELS_KEY = 'ai:recentModels';
export const AI_MAX_RECENT_MODELS = 5;
export const AI_MAX_THREADS = 20;
export const AI_TIMEOUT_MS = DEFAULT_AI_TIMEOUT_MS;
export const AI_MAX_HISTORY = 40;

// Kept verbatim for backward compatibility with Phase 4.5B tests.
export const AI_PLAINTEXT_KEY_WARNING =
  'API keys are stored locally in Chrome extension storage. They are not encrypted against someone with access to your browser profile. Do not configure API keys on shared or untrusted devices.';

// Honest Phase 4.5E encrypted-at-rest storage notice shown in Settings -> AI.
export const AI_KEY_STORAGE_NOTICE =
  'API keys are encrypted at rest with a device-bound Web Crypto key in IndexedDB and excluded from backups; they are decrypted in memory only when sending requests to your chosen provider.';

export const AI_PROVIDERS = PROVIDER_PRESETS;
export const validateAiEndpoint = coreValidateAiEndpoint;
export { AiError, sanitizeCustomHeaders, createProviderAdapter };

export function makeProviderId() {
  return `prov_${Math.random().toString(36).slice(2, 10)}`;
}

export function normalizeProviderProfile(raw = {}) {
  const rawType = String(raw?.type || raw?.provider || 'openai');
  const type = Object.hasOwn(PROVIDER_PRESETS, rawType) ? rawType : 'openai';
  const preset = PROVIDER_PRESETS[type];
  const id = String(raw?.id || makeProviderId()).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || makeProviderId();
  const label = String(raw?.label || preset.label).trim().slice(0, 60) || preset.label;
  const model = String(raw?.model ?? preset.defaultModel).trim().slice(0, 120);
  const endpoint = String(raw?.endpoint || preset.defaultEndpoint).trim().slice(0, 300);
  const apiKey = typeof raw?.apiKey === 'string' ? raw.apiKey.trim().slice(0, 400) : '';
  const allowLocalNetwork = Boolean(raw?.allowLocalNetwork);
  const customHeaders = sanitizeCustomHeaders(raw?.customHeaders || {});
  const timeoutMs = Number.isFinite(raw?.timeoutMs) && raw.timeoutMs >= 2000 ? Math.min(120_000, Math.round(raw.timeoutMs)) : DEFAULT_AI_TIMEOUT_MS;
  const fallbackModels = [];
  for (const fb of Array.isArray(raw?.fallbackModels) ? raw.fallbackModels : []) {
    const s = String(fb || '').trim().slice(0, 120);
    if (!s || s === model || fallbackModels.includes(s) || fallbackModels.length >= 5) continue;
    fallbackModels.push(s);
  }
  return {
    id,
    type,
    provider: type, // legacy alias
    label,
    model,
    fallbackModels,
    endpoint,
    apiKey,
    allowLocalNetwork,
    customHeaders,
    timeoutMs,
    usageTokens: Number.isFinite(raw?.usageTokens) ? Math.max(0, Math.floor(raw.usageTokens)) : 0,
    usageRequests: Number.isFinite(raw?.usageRequests) ? Math.max(0, Math.floor(raw.usageRequests)) : 0,
  };
}

/**
 * Legacy compatibility helper for single-profile callers.
 */
export function normalizeAiConfig(raw = {}) {
  return normalizeProviderProfile({ id: raw?.id || 'default', ...raw });
}

export function isAiConfigured(cfg) {
  if (!cfg) return false;
  const c = normalizeProviderProfile(cfg);
  const preset = PROVIDER_PRESETS[c.type];
  const ep = validateAiEndpoint(c.endpoint, { allowLocalNetwork: c.allowLocalNetwork });
  if (!ep.ok) return false;
  if (preset.needsKey && c.apiKey.length < 8) return false;
  return true;
}

/**
 * Return a credential-free summary safe for UI status badges or runtime messaging.
 */
export function toPublicProviderSummary(cfg) {
  if (!cfg) return null;
  const c = normalizeProviderProfile(cfg);
  const hasEncrypted = isEncryptedKeyEnvelope(cfg?.encryptedApiKey);
  return {
    id: c.id,
    type: c.type,
    label: c.label,
    model: c.model,
    fallbackModels: [...c.fallbackModels],
    endpoint: c.endpoint,
    hasApiKey: c.apiKey.length > 0 || hasEncrypted,
    encryptedAtRest: hasEncrypted || c.apiKey.length > 0,
    configured: isAiConfigured(c) || (hasEncrypted && validateAiEndpoint(c.endpoint, { allowLocalNetwork: c.allowLocalNetwork }).ok),
    local: Boolean(PROVIDER_PRESETS[c.type]?.local),
  };
}

/**
 * Strip plaintext apiKey and store encryptedApiKey envelope ONLY in chrome.storage.local.
 */
async function serializeProviderForStorage(raw, vaultDeps = {}) {
  const norm = normalizeProviderProfile(raw);
  const out = { ...norm };
  const plain = out.apiKey;
  delete out.apiKey;
  if (plain) {
    out.encryptedApiKey = await encryptApiKey(plain, out.id, vaultDeps);
  } else if (isEncryptedKeyEnvelope(raw?.encryptedApiKey)) {
    out.encryptedApiKey = raw.encryptedApiKey;
  } else {
    delete out.encryptedApiKey;
  }
  return out;
}

/**
 * Hydrate a stored provider record strictly in memory (migrating plaintext if found).
 */
async function hydrateProviderFromStorage(raw, vaultDeps = {}) {
  const norm = normalizeProviderProfile(raw);
  let migrated = false;
  if (isEncryptedKeyEnvelope(raw?.encryptedApiKey)) {
    try {
      norm.apiKey = await decryptApiKey(raw.encryptedApiKey, norm.id, vaultDeps);
    } catch {
      norm.apiKey = '';
      norm.keyDecryptError = true;
    }
    norm.encryptedApiKey = raw.encryptedApiKey;
  } else if (norm.apiKey) {
    migrated = true;
  }
  return { profile: norm, migrated };
}

/** Load all configured provider profiles (auto-migrating legacy ai:config & plaintext keys to AES-GCM). */
export async function loadAiProviders(st = store, vaultDeps = {}) {
  const gotList = await st.get(AI_PROVIDERS_KEY);
  const gotActive = await st.get(AI_ACTIVE_PROVIDER_KEY);
  let rawList = Array.isArray(gotList?.[AI_PROVIDERS_KEY]) ? gotList[AI_PROVIDERS_KEY] : [];
  let activeId = typeof gotActive?.[AI_ACTIVE_PROVIDER_KEY] === 'string' ? gotActive[AI_ACTIVE_PROVIDER_KEY] : '';
  let needsSave = false;

  if (!rawList.length) {
    const legacy = await st.get(AI_CONFIG_KEY);
    if (legacy?.[AI_CONFIG_KEY]) {
      rawList = [{ id: 'default', ...legacy[AI_CONFIG_KEY] }];
      activeId = 'default';
      needsSave = true;
    }
  }

  const hydrated = [];
  for (const r of rawList) {
    const { profile, migrated } = await hydrateProviderFromStorage(r, vaultDeps);
    if (migrated || (typeof r?.apiKey === 'string' && r.apiKey.length > 0)) needsSave = true;
    hydrated.push(profile);
  }

  if (activeId && !hydrated.some((p) => p.id === activeId)) {
    activeId = hydrated[0]?.id || '';
  }

  if (needsSave && hydrated.length) {
    const stored = [];
    for (const p of hydrated) stored.push(await serializeProviderForStorage(p, vaultDeps));
    const nextActive = activeId || hydrated[0]?.id || '';
    await st.set({ [AI_PROVIDERS_KEY]: stored, [AI_ACTIVE_PROVIDER_KEY]: nextActive });
    const activeStored = stored.find((p) => p.id === nextActive) || null;
    if (activeStored) await st.set({ [AI_CONFIG_KEY]: activeStored });
  }

  return { providers: hydrated, activeProviderId: activeId || hydrated[0]?.id || '' };
}

export async function saveAiProviders(providers, activeProviderId = '', st = store, vaultDeps = {}) {
  const clean = (Array.isArray(providers) ? providers : []).map(normalizeProviderProfile).slice(0, 20);
  const stored = [];
  for (const p of clean) stored.push(await serializeProviderForStorage(p, vaultDeps));
  const nextActive = clean.some((p) => p.id === activeProviderId) ? activeProviderId : (clean[0]?.id || '');
  await st.set({ [AI_PROVIDERS_KEY]: stored, [AI_ACTIVE_PROVIDER_KEY]: nextActive });
  const activeStored = stored.find((p) => p.id === nextActive) || null;
  if (activeStored) await st.set({ [AI_CONFIG_KEY]: activeStored });
  else await st.remove(AI_CONFIG_KEY);
  return { providers: clean, activeProviderId: nextActive };
}

export async function upsertAiProvider(profile, { setActive = false } = {}, st = store, vaultDeps = {}) {
  const { providers, activeProviderId } = await loadAiProviders(st, vaultDeps);
  const norm = normalizeProviderProfile(profile);
  const idx = providers.findIndex((p) => p.id === norm.id);
  if (idx >= 0) providers[idx] = norm;
  else providers.push(norm);
  const nextActive = setActive || !activeProviderId ? norm.id : activeProviderId;
  return saveAiProviders(providers, nextActive, st, vaultDeps);
}

export async function deleteAiProvider(providerId, st = store, vaultDeps = {}) {
  const { providers, activeProviderId } = await loadAiProviders(st, vaultDeps);
  const next = providers.filter((p) => p.id !== providerId);
  const nextActive = activeProviderId === providerId ? (next[0]?.id || '') : activeProviderId;
  return saveAiProviders(next, nextActive, st, vaultDeps);
}

export async function setActiveAiProvider(providerId, st = store, vaultDeps = {}) {
  const { providers } = await loadAiProviders(st, vaultDeps);
  if (!providers.some((p) => p.id === providerId)) return null;
  await st.set({ [AI_ACTIVE_PROVIDER_KEY]: providerId });
  const active = providers.find((p) => p.id === providerId) || null;
  if (active) await st.set({ [AI_CONFIG_KEY]: await serializeProviderForStorage(active, vaultDeps) });
  return active;
}

export async function loadAiThreads(st = store) {
  const got = await st.get(AI_THREADS_KEY);
  const arr = Array.isArray(got?.[AI_THREADS_KEY]) ? got[AI_THREADS_KEY] : [];
  return arr
    .filter((t) => t && typeof t.id === 'string')
    .slice(0, AI_MAX_THREADS)
    .map((t) => ({
      id: t.id.slice(0, 60),
      title: String(t.title || 'New chat').slice(0, 80),
      updatedAt: Number.isFinite(t.updatedAt) ? t.updatedAt : Date.now(),
      messages: (Array.isArray(t.messages) ? t.messages : [])
        .filter((m) => m && (m.role === 'user' || m.role === 'assistant'))
        .slice(-AI_MAX_HISTORY)
        .map((m) => ({
          role: m.role === 'assistant' ? 'assistant' : 'user',
          text: String(m.text || '').slice(0, 8000),
          ...(m.model ? { model: String(m.model).slice(0, 80) } : {}),
        })),
    }));
}

export async function saveAiThreads(threads, st = store) {
  const clean = (Array.isArray(threads) ? threads : []).slice(0, AI_MAX_THREADS).map((t) => ({
    id: String(t.id || '').slice(0, 60),
    title: String(t.title || 'New chat').slice(0, 80),
    updatedAt: Number.isFinite(t.updatedAt) ? t.updatedAt : Date.now(),
    messages: (Array.isArray(t.messages) ? t.messages : [])
      .filter((m) => m && (m.role === 'user' || m.role === 'assistant'))
      .slice(-AI_MAX_HISTORY)
      .map((m) => ({
        role: m.role === 'assistant' ? 'assistant' : 'user',
        text: String(m.text || '').slice(0, 8000),
        ...(m.model ? { model: String(m.model).slice(0, 80) } : {}),
      })),
  }));
  await st.set({ [AI_THREADS_KEY]: clean });
  return clean;
}

export async function saveAiThread(thread, st = store) {
  if (!thread || typeof thread.id !== 'string' || !thread.id.trim()) return loadAiThreads(st);
  const existing = await loadAiThreads(st);
  const firstUser = (Array.isArray(thread.messages) ? thread.messages : []).find((m) => m?.role === 'user' && m?.text);
  const derivedTitle = String(thread.title || firstUser?.text || 'New chat').replace(/\s+/g, ' ').trim().slice(0, 80) || 'New chat';
  const entry = {
    id: thread.id.trim().slice(0, 60),
    title: derivedTitle,
    updatedAt: Number.isFinite(thread.updatedAt) ? thread.updatedAt : Date.now(),
    messages: Array.isArray(thread.messages) ? thread.messages : [],
  };
  const rest = existing.filter((t) => t.id !== entry.id);
  return saveAiThreads([entry, ...rest], st);
}

export async function deleteAiThread(threadId, st = store) {
  const list = await loadAiThreads(st);
  return saveAiThreads(list.filter((t) => t.id !== threadId), st);
}

export async function getActiveAiProvider(st = store) {
  const { providers, activeProviderId } = await loadAiProviders(st);
  return providers.find((p) => p.id === activeProviderId) || null;
}

export async function loadAiConfig(st = store) {
  const active = await getActiveAiProvider(st);
  return active || normalizeAiConfig({});
}

export async function saveAiConfig(cfg, st = store) {
  const norm = normalizeProviderProfile({ id: cfg?.id || 'default', ...cfg });
  await upsertAiProvider(norm, { setActive: true }, st);
  return norm;
}

export async function clearAiConfig(st = store) {
  await st.remove(AI_CONFIG_KEY);
  await st.remove(AI_PROVIDERS_KEY);
  await st.remove(AI_ACTIVE_PROVIDER_KEY);
}

export async function loadAiHistory(st = store) {
  const got = await st.get(AI_HISTORY_KEY);
  return Array.isArray(got?.[AI_HISTORY_KEY]) ? got[AI_HISTORY_KEY].slice(-AI_MAX_HISTORY) : [];
}

export async function saveAiHistory(items, st = store) {
  const safe = (Array.isArray(items) ? items : [])
    .slice(-AI_MAX_HISTORY)
    .map((m) => ({
      role: m?.role === 'assistant' ? 'assistant' : 'user',
      text: String(m?.text || '').slice(0, 8000),
      at: Number.isFinite(m?.at) ? m.at : Date.now(),
    }));
  await st.set({ [AI_HISTORY_KEY]: safe });
  return safe;
}

export async function clearAiHistory(st = store) {
  await st.remove(AI_HISTORY_KEY);
}

export const SYSTEM_PROMPT = [
  'You are SmartTabs Assistant, a concise developer and productivity helper inside the browser.',
  'Never claim to have modified files, tasks, notes, repositories, or external web pages directly.',
  'When suggesting a task to create, include a line formatted exactly as: TASK_DRAFT: <title> | <priority: low/med/high/none> | <due: YYYY-MM-DD or none>',
  'Keep responses focused, practical, and safe. Never output executable script tags or unsafe HTML.',
].join('\n');

/**
 * Send a chat request using the modular provider adapter layer.
 * Preserves legacy `sendAiRequest` signature for ai-assistant.js and app.js.
 */
export async function sendAiRequest({ config, messages, contextText = '', signal, timeoutMs = AI_TIMEOUT_MS, stream = false, onChunk, fetchImpl = globalThis.fetch }) {
  const cfg = normalizeProviderProfile(config);
  if (!isAiConfigured(cfg)) {
    throw new AiError('UNCONFIGURED', 'No AI provider is configured yet. Open Settings → AI to connect one.', { provider: cfg.type });
  }
  const systemPrompt = contextText ? `${SYSTEM_PROMPT}\n\nUser-approved local context:\n${contextText}` : SYSTEM_PROMPT;
  const adapter = createProviderAdapter(cfg, { fetchImpl });
  return adapter.sendMessage({
    messages: (Array.isArray(messages) ? messages : []).slice(-12),
    systemPrompt,
    model: cfg.model,
    stream,
    onChunk,
    signal,
    timeoutMs,
  });
}

export async function discoverProviderModels(config, { signal, fetchImpl = globalThis.fetch } = {}) {
  const adapter = createProviderAdapter(normalizeProviderProfile(config), { fetchImpl });
  return adapter.listModels({ signal });
}

export async function testProviderConnection(config, { signal, fetchImpl = globalThis.fetch } = {}) {
  const adapter = createProviderAdapter(normalizeProviderProfile(config), { fetchImpl });
  return adapter.checkConnection({ model: config?.model, signal });
}

export async function loadRecentModels(providerId = '', st = store) {
  const got = await st.get(AI_RECENT_MODELS_KEY);
  const map = got?.[AI_RECENT_MODELS_KEY];
  if (!map || typeof map !== 'object' || Array.isArray(map)) return [];
  const key = String(providerId || '').trim();
  const list = Array.isArray(map[key]) ? map[key] : [];
  return list.filter((m) => typeof m === 'string' && m.trim()).slice(0, AI_MAX_RECENT_MODELS);
}

export async function recordRecentModel(providerId, modelId, st = store) {
  const key = String(providerId || '').trim();
  const m = String(modelId || '').trim().slice(0, 120);
  if (!key || !m) return [];
  const got = await st.get(AI_RECENT_MODELS_KEY);
  const prev = got?.[AI_RECENT_MODELS_KEY];
  const map = prev && typeof prev === 'object' && !Array.isArray(prev) ? { ...prev } : {};
  const list = Array.isArray(map[key]) ? map[key].filter((x) => typeof x === 'string' && x !== m) : [];
  const next = [m, ...list].slice(0, AI_MAX_RECENT_MODELS);
  map[key] = next;
  await st.set({ [AI_RECENT_MODELS_KEY]: map });
  return next;
}
