// Streaming chat controller (Phase 4.5B).
// Guarantees:
// - Incremental partial chunks via onChunk(delta, fullText)
// - Explicit cancellation via AbortController
// - Conversation-epoch guard so stale chunks NEVER bleed into a new conversation
// - Zero automatic retries (never duplicates output or incurs unexpected costs)
import { createProviderAdapter } from './provider-registry.js';
import { AiError } from './provider-utils.js';

export function createStreamingChatController({ fetchImpl = globalThis.fetch } = {}) {
  let activeCtrl = null;
  let activeGen = 0;

  return {
    isRunning: () => Boolean(activeCtrl),

    stop() {
      activeGen += 1;
      if (activeCtrl) {
        activeCtrl.abort();
        activeCtrl = null;
      }
    },

    async send({
      providerConfig,
      messages,
      systemPrompt = '',
      model,
      stream = true,
      conversationId = '',
      getActiveConversationId = () => conversationId,
      onChunk,
      onComplete,
      onError,
    }) {
      // Cancel any prior in-flight stream cleanly so responses never overlap or duplicate
      this.stop();
      const myGen = ++activeGen;
      const ctrl = new AbortController();
      activeCtrl = ctrl;

      const isCurrent = () => myGen === activeGen && getActiveConversationId() === conversationId;

      try {
        const adapter = createProviderAdapter(providerConfig, { fetchImpl });
        const result = await adapter.sendMessage({
          messages,
          systemPrompt,
          model,
          stream,
          signal: ctrl.signal,
          onChunk: (delta, full) => {
            if (!isCurrent()) return;
            onChunk?.(delta, full);
          },
        });
        if (!isCurrent()) return null;
        onComplete?.(result);
        return result;
      } catch (err) {
        if (!isCurrent()) return null;
        const normalized = err instanceof AiError
          ? err
          : new AiError('UNKNOWN', err?.message || 'AI request failed.');
        onError?.(normalized);
        throw normalized;
      } finally {
        if (myGen === activeGen) activeCtrl = null;
      }
    },
  };
}
