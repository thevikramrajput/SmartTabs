// OpenRouter adapter (OpenAI-compatible with optional attribution headers).
import { createOpenAiCompatibleAdapter } from './openai-adapter.js';

export const OPENROUTER_DEFAULT_ENDPOINT = 'https://openrouter.ai/api/v1';

export function createOpenRouterAdapter(config, { fetchImpl = globalThis.fetch } = {}) {
  return createOpenAiCompatibleAdapter(
    {
      ...config,
      type: 'openrouter',
      label: config.label || 'OpenRouter',
      endpoint: config.endpoint || OPENROUTER_DEFAULT_ENDPOINT,
    },
    {
      fetchImpl,
      extraHeaders: {
        'X-Title': 'SmartTabs AI',
      },
      offlineHint: 'Could not reach OpenRouter (https://openrouter.ai). Check your internet connection.',
    }
  );
}
