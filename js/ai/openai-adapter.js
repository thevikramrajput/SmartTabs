// OpenAI-compatible chat completions adapter (also reused by OpenRouter, LM Studio, and Custom).
import {
  AiError,
  DEFAULT_AI_TEMPERATURE,
  DEFAULT_AI_TIMEOUT_MS,
  createLinkedAbort,
  mapHttpError,
  parseSseStream,
  sanitizeCustomHeaders,
  validateAiEndpoint,
} from './provider-utils.js';

export function buildChatCompletionsUrl(baseUrl) {
  const clean = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (clean.endsWith('/chat/completions')) return clean;
  if (clean.endsWith('/v1')) return `${clean}/chat/completions`;
  return `${clean}/v1/chat/completions`;
}

export function buildModelsUrl(baseUrl) {
  const clean = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (clean.endsWith('/chat/completions')) return clean.replace(/\/chat\/completions$/, '/models');
  if (clean.endsWith('/v1')) return `${clean}/models`;
  return `${clean}/v1/models`;
}

export function createOpenAiCompatibleAdapter(config, { extraHeaders = {}, offlineHint = '', fetchImpl = globalThis.fetch } = {}) {
  const providerId = config.type || config.id || 'openai';
  const baseEndpoint = config.endpoint || 'https://api.openai.com/v1';
  const apiKey = typeof config.apiKey === 'string' ? config.apiKey.trim() : '';
  const timeoutMs = Number.isFinite(config.timeoutMs) && config.timeoutMs >= 2000 ? Math.min(120_000, config.timeoutMs) : DEFAULT_AI_TIMEOUT_MS;
  const allowLocalNetwork = Boolean(config.allowLocalNetwork);
  const safeExtra = sanitizeCustomHeaders({ ...extraHeaders, ...(config.customHeaders || {}) });

  const buildHeaders = () => {
    const h = { 'Content-Type': 'application/json', ...safeExtra };
    if (apiKey) h.Authorization = `Bearer ${apiKey}`;
    return h;
  };

  return {
    id: providerId,
    label: config.label || 'OpenAI-compatible',
    supportsStreaming: true,
    supportsModelDiscovery: true,

    async listModels({ signal } = {}) {
      const ep = validateAiEndpoint(baseEndpoint, { allowLocalNetwork });
      if (!ep.ok) throw new AiError('BAD_ENDPOINT', ep.reason, { provider: providerId });
      const linked = createLinkedAbort(signal, Math.min(10_000, timeoutMs));
      try {
        const res = await fetchImpl(buildModelsUrl(ep.url), {
          method: 'GET',
          headers: buildHeaders(),
          credentials: 'omit',
          signal: linked.signal,
        });
        if (!res.ok) {
          throw mapHttpError({ status: res.status, provider: providerId, apiKey, bodyText: await res.text().catch(() => '') });
        }
        const json = await res.json().catch(() => null);
        const list = Array.isArray(json?.data) ? json.data : [];
        return list.map((m) => String(m?.id || '').trim()).filter(Boolean).slice(0, 200);
      } catch (e) {
        if (e instanceof AiError) throw e;
        if (e?.name === 'AbortError') {
          throw new AiError(linked.isTimedOut() ? 'TIMEOUT' : 'CANCELLED', linked.isTimedOut() ? 'Model discovery timed out.' : 'Cancelled.', { provider: providerId });
        }
        throw new AiError('NETWORK', offlineHint || 'Could not reach AI provider endpoint.', { provider: providerId });
      } finally {
        linked.cleanup();
      }
    },

    async sendMessage({ messages, systemPrompt = '', model, stream = true, onChunk, signal, timeoutMs: overrideMs, maxTokens } = {}) {
      const ep = validateAiEndpoint(baseEndpoint, { allowLocalNetwork });
      if (!ep.ok) throw new AiError('BAD_ENDPOINT', ep.reason, { provider: providerId });
      const useModel = String(model || config.model || '').trim();
      if (!useModel) throw new AiError('BAD_MODEL', 'Select or enter a model identifier first.', { provider: providerId });

      const cleanMsgs = (Array.isArray(messages) ? messages : [])
        .filter((m) => m && typeof m.text === 'string' && m.text.trim())
        .map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.text.trim().slice(0, 8000) }));
      if (!cleanMsgs.length) throw new AiError('EMPTY_PROMPT', 'Enter a message first.', { provider: providerId });

      const reqMessages = systemPrompt ? [{ role: 'system', content: systemPrompt }, ...cleanMsgs] : cleanMsgs;
      const body = {
        model: useModel,
        messages: reqMessages,
        temperature: DEFAULT_AI_TEMPERATURE,
        stream: Boolean(stream && onChunk),
        ...(Number.isFinite(maxTokens) && maxTokens > 0 ? { max_tokens: Math.floor(maxTokens) } : {}),
      };

      const linked = createLinkedAbort(signal, overrideMs ?? timeoutMs);
      try {
        const res = await fetchImpl(buildChatCompletionsUrl(ep.url), {
          method: 'POST',
          headers: buildHeaders(),
          body: JSON.stringify(body),
          credentials: 'omit',
          signal: linked.signal,
        });
        if (!res.ok) {
          throw mapHttpError({
            status: res.status,
            provider: providerId,
            apiKey,
            bodyText: await res.text().catch(() => ''),
          });
        }

        if (body.stream && res.body) {
          let full = '';
          let tokens = 0;
          for await (const evt of parseSseStream(res.body)) {
            const delta = evt?.choices?.[0]?.delta?.content;
            if (typeof delta === 'string' && delta.length > 0) {
              full += delta;
              onChunk?.(delta, full);
            }
            if (evt?.usage?.total_tokens) tokens = Number(evt.usage.total_tokens) || tokens;
          }
          if (!full.trim()) {
            throw new AiError('EMPTY_RESPONSE', 'The provider returned an empty stream.', { provider: providerId });
          }
          return { text: full, tokens, model: useModel, provider: providerId };
        }

        const json = await res.json().catch(() => null);
        const text = String(json?.choices?.[0]?.message?.content || '').trim();
        const tokens = Number(json?.usage?.total_tokens) || 0;
        if (!text) {
          throw new AiError('EMPTY_RESPONSE', 'The provider returned an empty response.', { provider: providerId });
        }
        return { text, tokens, model: useModel, provider: providerId };
      } catch (e) {
        if (e instanceof AiError) throw e;
        if (e?.name === 'AbortError') {
          throw new AiError(
            linked.isTimedOut() ? 'TIMEOUT' : 'CANCELLED',
            linked.isTimedOut() ? 'AI request timed out.' : 'Generation stopped.',
            { provider: providerId }
          );
        }
        throw new AiError('NETWORK', offlineHint || 'Could not reach AI provider endpoint.', { provider: providerId });
      } finally {
        linked.cleanup();
      }
    },

    async checkConnection({ model, signal } = {}) {
      try {
        const models = await this.listModels({ signal });
        return { ok: true, modelsCount: models.length, models: models.slice(0, 20), message: `Connected (${models.length} models available).` };
      } catch (e) {
        if (e?.code === 'MODEL_NOT_FOUND' || e?.code === 'HTTP_ERROR') {
          // Some OpenAI-compatible gateways do not implement /models; fall back to a minimal chat ping
          const res = await this.sendMessage({
            messages: [{ role: 'user', text: 'Reply with: OK' }],
            model,
            stream: false,
            timeoutMs: 12_000,
            signal,
          });
          return { ok: true, modelsCount: 0, models: [], message: `Connected (${res.model}).` };
        }
        throw e;
      }
    },
  };
}
