// Ollama local model adapter (Phase 4.5B).
// Uses /api/tags for model discovery and /api/chat NDJSON streaming.
import {
  AiError,
  DEFAULT_AI_TIMEOUT_MS,
  createLinkedAbort,
  mapHttpError,
  parseNdjsonStream,
  validateAiEndpoint,
} from './provider-utils.js';

export const OLLAMA_DEFAULT_ENDPOINT = 'http://127.0.0.1:11434';
const OLLAMA_OFFLINE_HINT = 'Ollama is not reachable at this URL. Start Ollama locally (e.g. `ollama serve`) and ensure OLLAMA_ORIGINS allows this extension.';

export function createOllamaAdapter(config, { fetchImpl = globalThis.fetch } = {}) {
  const baseEndpoint = config.endpoint || OLLAMA_DEFAULT_ENDPOINT;
  const timeoutMs = Number.isFinite(config.timeoutMs) && config.timeoutMs >= 2000 ? Math.min(120_000, config.timeoutMs) : DEFAULT_AI_TIMEOUT_MS;
  const allowLocalNetwork = Boolean(config.allowLocalNetwork);

  return {
    id: 'ollama',
    label: config.label || 'Ollama (local)',
    supportsStreaming: true,
    supportsModelDiscovery: true,

    async listModels({ signal } = {}) {
      const ep = validateAiEndpoint(baseEndpoint, { allowLocalNetwork });
      if (!ep.ok) throw new AiError('BAD_ENDPOINT', ep.reason, { provider: 'ollama' });
      const linked = createLinkedAbort(signal, Math.min(8_000, timeoutMs));
      try {
        const res = await fetchImpl(`${ep.url}/api/tags`, {
          method: 'GET',
          credentials: 'omit',
          signal: linked.signal,
        });
        if (!res.ok) {
          throw mapHttpError({ status: res.status, provider: 'ollama', localHint: 'Ollama API endpoint not found.' });
        }
        const json = await res.json().catch(() => null);
        const list = Array.isArray(json?.models) ? json.models : [];
        return list.map((m) => String(m?.name || m?.model || '').trim()).filter(Boolean);
      } catch (e) {
        if (e instanceof AiError) throw e;
        if (e?.name === 'AbortError') {
          throw new AiError(linked.isTimedOut() ? 'TIMEOUT' : 'CANCELLED', linked.isTimedOut() ? 'Timed out connecting to Ollama.' : 'Cancelled.', { provider: 'ollama' });
        }
        throw new AiError('NETWORK', OLLAMA_OFFLINE_HINT, { provider: 'ollama' });
      } finally {
        linked.cleanup();
      }
    },

    async sendMessage({ messages, systemPrompt = '', model, stream = true, onChunk, signal, timeoutMs: overrideMs, maxTokens } = {}) {
      const ep = validateAiEndpoint(baseEndpoint, { allowLocalNetwork });
      if (!ep.ok) throw new AiError('BAD_ENDPOINT', ep.reason, { provider: 'ollama' });
      const useModel = String(model || config.model || '').trim();
      if (!useModel) throw new AiError('BAD_MODEL', 'Select an installed Ollama model (e.g. llama3.2).', { provider: 'ollama' });

      const cleanMsgs = (Array.isArray(messages) ? messages : [])
        .filter((m) => m && typeof m.text === 'string' && m.text.trim())
        .map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.text.trim().slice(0, 8000) }));
      if (!cleanMsgs.length) throw new AiError('EMPTY_PROMPT', 'Enter a message first.', { provider: 'ollama' });

      const body = {
        model: useModel,
        messages: systemPrompt ? [{ role: 'system', content: systemPrompt }, ...cleanMsgs] : cleanMsgs,
        stream: Boolean(stream && onChunk),
        ...(Number.isFinite(maxTokens) && maxTokens > 0 ? { options: { num_predict: Math.floor(maxTokens) } } : {}),
      };

      const linked = createLinkedAbort(signal, overrideMs ?? timeoutMs);
      try {
        const res = await fetchImpl(`${ep.url}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          credentials: 'omit',
          signal: linked.signal,
        });
        if (!res.ok) {
          throw mapHttpError({
            status: res.status,
            provider: 'ollama',
            bodyText: await res.text().catch(() => ''),
            localHint: `Ollama model "${useModel}" is not installed. Run \`ollama pull ${useModel}\` first.`,
          });
        }

        if (body.stream && res.body) {
          let full = '';
          let tokens = 0;
          for await (const evt of parseNdjsonStream(res.body)) {
            if (evt?.error) {
              throw new AiError('PROVIDER_ERROR', `Ollama error: ${String(evt.error).slice(0, 160)}`, { provider: 'ollama' });
            }
            const delta = evt?.message?.content;
            if (typeof delta === 'string' && delta.length > 0) {
              full += delta;
              onChunk?.(delta, full);
            }
            if (evt?.done && (evt.eval_count || evt.prompt_eval_count)) {
              tokens = (Number(evt.eval_count) || 0) + (Number(evt.prompt_eval_count) || 0);
            }
          }
          if (!full.trim()) {
            throw new AiError('EMPTY_RESPONSE', 'Ollama returned an empty stream.', { provider: 'ollama' });
          }
          return { text: full, tokens, model: useModel, provider: 'ollama' };
        }

        const json = await res.json().catch(() => null);
        const text = String(json?.message?.content || '').trim();
        const tokens = (Number(json?.eval_count) || 0) + (Number(json?.prompt_eval_count) || 0);
        if (!text) {
          throw new AiError('EMPTY_RESPONSE', 'Ollama returned an empty response.', { provider: 'ollama' });
        }
        return { text, tokens, model: useModel, provider: 'ollama' };
      } catch (e) {
        if (e instanceof AiError) throw e;
        if (e?.name === 'AbortError') {
          throw new AiError(linked.isTimedOut() ? 'TIMEOUT' : 'CANCELLED', linked.isTimedOut() ? 'Ollama request timed out.' : 'Generation stopped.', { provider: 'ollama' });
        }
        throw new AiError('NETWORK', OLLAMA_OFFLINE_HINT, { provider: 'ollama' });
      } finally {
        linked.cleanup();
      }
    },

    async checkConnection({ signal } = {}) {
      const models = await this.listModels({ signal });
      return {
        ok: true,
        modelsCount: models.length,
        models: models.slice(0, 30),
        message: models.length ? `Ollama running (${models.length} models installed).` : 'Ollama running, but no models installed yet. Run `ollama pull <model>`.',
      };
    },
  };
}
