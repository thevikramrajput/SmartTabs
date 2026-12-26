// Google Gemini adapter (Phase 4.5B).
// SECURITY: API key is sent STRICTLY in the `x-goog-api-key` HTTP header — NEVER in the URL query string.
import {
  AiError,
  DEFAULT_AI_TIMEOUT_MS,
  createLinkedAbort,
  parseSseStream,
  scrubSecretFromMessage,
  validateAiEndpoint,
} from './provider-utils.js';

export const GEMINI_DEFAULT_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta';

function mapGeminiError(status, rawBody, apiKey) {
  let msg = '';
  try {
    const parsed = JSON.parse(rawBody || '{}');
    msg = String(parsed?.error?.message || '');
  } catch {
    msg = '';
  }
  const safeMsg = scrubSecretFromMessage(msg, apiKey);
  const suffix = safeMsg ? ` (${safeMsg})` : '';
  if (status === 400 && /api.?key/i.test(safeMsg)) {
    return new AiError('AUTH', 'Gemini rejected the API key. Check your key in Settings → AI.', { status, provider: 'gemini' });
  }
  if (status === 400) {
    return new AiError('BAD_REQUEST', `Gemini rejected the request${suffix}.`, { status, provider: 'gemini', detail: safeMsg });
  }
  if (status === 401 || status === 403) {
    return new AiError('AUTH', `Gemini authentication failed. Verify your API key and API access${suffix}.`, { status, provider: 'gemini', detail: safeMsg });
  }
  if (status === 404) {
    return new AiError('MODEL_NOT_FOUND', `Gemini model not found${suffix}. Choose a valid model (e.g. gemini-2.0-flash).`, { status, provider: 'gemini', detail: safeMsg });
  }
  if (status === 429) {
    return new AiError('RATE_LIMIT', `Gemini rate limit or quota exceeded${suffix}. Wait a moment and retry.`, { status, provider: 'gemini', detail: safeMsg });
  }
  return new AiError('HTTP_ERROR', `Gemini returned HTTP ${status}${suffix}.`, { status, provider: 'gemini', detail: safeMsg });
}

export function createGeminiAdapter(config, { fetchImpl = globalThis.fetch } = {}) {
  const baseEndpoint = config.endpoint || GEMINI_DEFAULT_ENDPOINT;
  const apiKey = typeof config.apiKey === 'string' ? config.apiKey.trim() : '';
  const timeoutMs = Number.isFinite(config.timeoutMs) && config.timeoutMs >= 2000 ? Math.min(120_000, config.timeoutMs) : DEFAULT_AI_TIMEOUT_MS;

  const headers = () => {
    const h = { 'Content-Type': 'application/json' };
    if (apiKey) h['x-goog-api-key'] = apiKey;
    return h;
  };

  return {
    id: 'gemini',
    label: config.label || 'Google Gemini',
    supportsStreaming: true,
    supportsModelDiscovery: true,

    async listModels({ signal } = {}) {
      const ep = validateAiEndpoint(baseEndpoint);
      if (!ep.ok) throw new AiError('BAD_ENDPOINT', ep.reason, { provider: 'gemini' });
      const linked = createLinkedAbort(signal, Math.min(10_000, timeoutMs));
      try {
        const res = await fetchImpl(`${ep.url}/models`, {
          method: 'GET',
          headers: headers(),
          credentials: 'omit',
          signal: linked.signal,
        });
        if (!res.ok) throw mapGeminiError(res.status, await res.text().catch(() => ''), apiKey);
        const json = await res.json().catch(() => null);
        const list = Array.isArray(json?.models) ? json.models : [];
        return list
          .filter((m) => Array.isArray(m?.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
          .map((m) => String(m?.name || '').replace(/^models\//, '').trim())
          .filter(Boolean)
          .slice(0, 100);
      } catch (e) {
        if (e instanceof AiError) throw e;
        if (e?.name === 'AbortError') {
          throw new AiError(linked.isTimedOut() ? 'TIMEOUT' : 'CANCELLED', linked.isTimedOut() ? 'Gemini request timed out.' : 'Cancelled.', { provider: 'gemini' });
        }
        throw new AiError('NETWORK', 'Could not reach Google Gemini API.', { provider: 'gemini' });
      } finally {
        linked.cleanup();
      }
    },

    async sendMessage({ messages, systemPrompt = '', model, stream = true, onChunk, signal, timeoutMs: overrideMs, maxTokens } = {}) {
      const ep = validateAiEndpoint(baseEndpoint);
      if (!ep.ok) throw new AiError('BAD_ENDPOINT', ep.reason, { provider: 'gemini' });
      if (!apiKey) throw new AiError('AUTH', 'Enter your Gemini API key in Settings → AI.', { provider: 'gemini' });
      const useModel = String(model || config.model || 'gemini-2.0-flash').replace(/^models\//, '').trim();
      if (!useModel) throw new AiError('BAD_MODEL', 'Select a Gemini model.', { provider: 'gemini' });

      const cleanMsgs = (Array.isArray(messages) ? messages : [])
        .filter((m) => m && typeof m.text === 'string' && m.text.trim())
        .map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.text.trim().slice(0, 8000) }] }));
      if (!cleanMsgs.length) throw new AiError('EMPTY_PROMPT', 'Enter a message first.', { provider: 'gemini' });

      const body = { contents: cleanMsgs };
      if (systemPrompt) body.systemInstruction = { parts: [{ text: systemPrompt }] };
      if (Number.isFinite(maxTokens) && maxTokens > 0) {
        body.generationConfig = { maxOutputTokens: Math.floor(maxTokens) };
      }

      const useStream = Boolean(stream && onChunk);
      const url = useStream
        ? `${ep.url}/models/${encodeURIComponent(useModel)}:streamGenerateContent?alt=sse`
        : `${ep.url}/models/${encodeURIComponent(useModel)}:generateContent`;

      const linked = createLinkedAbort(signal, overrideMs ?? timeoutMs);
      try {
        const res = await fetchImpl(url, {
          method: 'POST',
          headers: headers(),
          body: JSON.stringify(body),
          credentials: 'omit',
          signal: linked.signal,
        });
        if (!res.ok) throw mapGeminiError(res.status, await res.text().catch(() => ''), apiKey);

        const contentType = String(res.headers?.get?.('content-type') || '').toLowerCase();
        const isJsonFallback = contentType.includes('application/json') && !contentType.includes('text/event-stream');

        if (useStream && res.body && !isJsonFallback) {
          let full = '';
          let tokens = 0;
          let blockReason = '';
          let finishReason = '';
          for await (const evt of parseSseStream(res.body)) {
            if (evt?.error?.message) {
              throw mapGeminiError(Number(evt.error.code) || 500, JSON.stringify(evt), apiKey);
            }
            if (evt?.promptFeedback?.blockReason) {
              blockReason = String(evt.promptFeedback.blockReason);
            }
            const cand = evt?.candidates?.[0];
            if (cand?.finishReason) finishReason = String(cand.finishReason);
            const parts = cand?.content?.parts;
            const delta = Array.isArray(parts) ? parts.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('') : '';
            if (delta) {
              full += delta;
              onChunk?.(delta, full);
            }
            if (evt?.usageMetadata?.totalTokenCount) {
              tokens = Number(evt.usageMetadata.totalTokenCount) || tokens;
            }
          }
          if (!full.trim()) {
            const reason = blockReason ? ` (blocked: ${blockReason})` : (finishReason ? ` (finish: ${finishReason})` : '');
            throw new AiError('EMPTY_RESPONSE', `Gemini returned an empty stream${reason}.`, { provider: 'gemini' });
          }
          return { text: full, tokens, model: useModel, provider: 'gemini' };
        }

        const json = await res.json().catch(() => null);
        if (json?.error?.message) {
          throw mapGeminiError(Number(json.error.code) || res.status || 400, JSON.stringify(json), apiKey);
        }
        const cand = json?.candidates?.[0];
        const text = cand?.content?.parts?.map((p) => p?.text || '').join('').trim() || '';
        const tokens = Number(json?.usageMetadata?.totalTokenCount) || 0;
        if (!text) {
          const blockReason = json?.promptFeedback?.blockReason ? ` (blocked: ${json.promptFeedback.blockReason})` : '';
          const finishReason = cand?.finishReason ? ` (finish: ${cand.finishReason})` : '';
          throw new AiError('EMPTY_RESPONSE', `Gemini returned an empty response${blockReason || finishReason}.`, { provider: 'gemini' });
        }
        if (useStream && onChunk) onChunk(text, text);
        return { text, tokens, model: useModel, provider: 'gemini' };
      } catch (e) {
        if (e instanceof AiError) throw e;
        if (e?.name === 'AbortError') {
          throw new AiError(linked.isTimedOut() ? 'TIMEOUT' : 'CANCELLED', linked.isTimedOut() ? 'Gemini request timed out.' : 'Generation stopped.', { provider: 'gemini' });
        }
        throw new AiError('NETWORK', 'Could not reach Google Gemini API.', { provider: 'gemini' });
      } finally {
        linked.cleanup();
      }
    },

    async checkConnection({ signal } = {}) {
      const models = await this.listModels({ signal });
      return { ok: true, modelsCount: models.length, models: models.slice(0, 20), message: `Connected (${models.length} Gemini models available).` };
    },
  };
}
