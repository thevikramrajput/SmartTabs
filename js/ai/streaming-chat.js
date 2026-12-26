// Streaming chat controller (Phase 4.5B).
// Guarantees:
// - Incremental partial chunks via onChunk(delta, fullText)
// - Explicit cancellation via AbortController
// - Conversation-epoch guard so stale chunks NEVER bleed into a new conversation
// - Zero automatic retries (never duplicates output or incurs unexpected costs)
import { createProviderAdapter } from './provider-registry.js';
import { AiError, buildModelAttemptOrder, isFailoverEligibleError } from './provider-utils.js';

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
      fallbackModels,
      stream = true,
      conversationId = '',
      getActiveConversationId = () => conversationId,
      onChunk,
      onFallback,
      onComplete,
      onError,
    }) {
      // Cancel any prior in-flight stream cleanly so responses never overlap or duplicate
      this.stop();
      const myGen = ++activeGen;
      const ctrl = new AbortController();
      activeCtrl = ctrl;

      const isCurrent = () => myGen === activeGen && getActiveConversationId() === conversationId;
      const attemptOrder = buildModelAttemptOrder(
        model || providerConfig?.model,
        Array.isArray(fallbackModels) ? fallbackModels : (providerConfig?.fallbackModels || [])
      );

      try {
        const adapter = createProviderAdapter(providerConfig, { fetchImpl });
        let lastErr = null;
        for (let i = 0; i < attemptOrder.length; i++) {
          const useModel = attemptOrder[i];
          let emittedAny = false;
          try {
            const result = await adapter.sendMessage({
              messages,
              systemPrompt,
              model: useModel,
              stream,
              signal: ctrl.signal,
              onChunk: (delta, full) => {
                if (!isCurrent()) return;
                emittedAny = true;
                onChunk?.(delta, full, useModel);
              },
            });
            if (!isCurrent()) return null;
            const finalRes = result?.model ? result : { ...result, model: useModel };
            onComplete?.(finalRes);
            return finalRes;
          } catch (err) {
            lastErr = err;
            if (!isCurrent()) return null;
            const canFailover = !emittedAny && !ctrl.signal.aborted && i < attemptOrder.length - 1 && isFailoverEligibleError(err);
            if (!canFailover) throw err;
            try {
              onFallback?.({ fromModel: useModel, toModel: attemptOrder[i + 1], reason: err?.message || err?.code || 'unavailable' });
            } catch { /* ignore UI error */ }
          }
        }
        throw lastErr || new AiError('UNKNOWN', 'AI request failed.');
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
