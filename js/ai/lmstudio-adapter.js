// LM Studio local server adapter (OpenAI-compatible /v1 API).
import { createOpenAiCompatibleAdapter } from './openai-adapter.js';

export const LMSTUDIO_DEFAULT_ENDPOINT = 'http://127.0.0.1:1234/v1';

export function createLmStudioAdapter(config, { fetchImpl = globalThis.fetch } = {}) {
  return createOpenAiCompatibleAdapter(
    {
      ...config,
      type: 'lmstudio',
      label: config.label || 'LM Studio (local)',
      endpoint: config.endpoint || LMSTUDIO_DEFAULT_ENDPOINT,
      apiKey: config.apiKey || '',
    },
    {
      fetchImpl,
      offlineHint: 'LM Studio server is not reachable. Open LM Studio → Developer → Start Server (default port 1234) and load a model.',
    }
  );
}
