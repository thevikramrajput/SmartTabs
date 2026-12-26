// Custom OpenAI-compatible provider adapter (safe headers + endpoint validation).
import { createOpenAiCompatibleAdapter } from './openai-adapter.js';

export function createCustomAdapter(config, { fetchImpl = globalThis.fetch } = {}) {
  return createOpenAiCompatibleAdapter(
    {
      ...config,
      type: 'custom',
      label: config.label || 'Custom endpoint',
    },
    {
      fetchImpl,
      offlineHint: 'Could not reach your custom AI endpoint. Check URL, TLS certificate, and CORS settings.',
    }
  );
}
