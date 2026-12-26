// Provider adapter registry for SmartTabs Phase 4.5B.
import { createCustomAdapter } from './custom-adapter.js';
import { createGeminiAdapter, GEMINI_DEFAULT_ENDPOINT } from './gemini-adapter.js';
import { createLmStudioAdapter, LMSTUDIO_DEFAULT_ENDPOINT } from './lmstudio-adapter.js';
import { createOllamaAdapter, OLLAMA_DEFAULT_ENDPOINT } from './ollama-adapter.js';
import { createOpenAiCompatibleAdapter } from './openai-adapter.js';
import { createOpenRouterAdapter, OPENROUTER_DEFAULT_ENDPOINT } from './openrouter-adapter.js';

export const FREELLMAPI_LOCAL_ENDPOINT = 'http://localhost:3001/v1';

export const PROVIDER_PRESETS = Object.freeze({
  openai: {
    id: 'openai',
    label: 'OpenAI-compatible',
    defaultModel: 'gpt-4o-mini',
    defaultEndpoint: 'https://api.openai.com/v1',
    needsKey: true,
    local: false,
    docsUrl: 'https://platform.openai.com/api-keys',
  },
  gemini: {
    id: 'gemini',
    label: 'Google Gemini',
    defaultModel: 'gemini-2.0-flash',
    defaultEndpoint: GEMINI_DEFAULT_ENDPOINT,
    needsKey: true,
    local: false,
    docsUrl: 'https://aistudio.google.com/apikey',
  },
  openrouter: {
    id: 'openrouter',
    label: 'OpenRouter',
    defaultModel: 'openai/gpt-4o-mini',
    defaultEndpoint: OPENROUTER_DEFAULT_ENDPOINT,
    needsKey: true,
    local: false,
    docsUrl: 'https://openrouter.ai/keys',
  },
  ollama: {
    id: 'ollama',
    label: 'Ollama (local)',
    defaultModel: 'llama3.2',
    defaultEndpoint: OLLAMA_DEFAULT_ENDPOINT,
    needsKey: false,
    local: true,
    docsUrl: 'https://ollama.com/download',
  },
  lmstudio: {
    id: 'lmstudio',
    label: 'LM Studio (local)',
    defaultModel: '',
    defaultEndpoint: LMSTUDIO_DEFAULT_ENDPOINT,
    needsKey: false,
    local: true,
    docsUrl: 'https://lmstudio.ai/docs',
  },
  custom: {
    id: 'custom',
    label: 'Custom OpenAI-compatible',
    defaultModel: '',
    defaultEndpoint: '',
    needsKey: false,
    local: false,
    docsUrl: '',
  },
});

export function createProviderAdapter(config, deps = {}) {
  const type = String(config?.type || config?.provider || 'openai');
  switch (type) {
    case 'gemini':
      return createGeminiAdapter(config, deps);
    case 'openrouter':
      return createOpenRouterAdapter(config, deps);
    case 'ollama':
      return createOllamaAdapter(config, deps);
    case 'lmstudio':
      return createLmStudioAdapter(config, deps);
    case 'custom':
      return createCustomAdapter(config, deps);
    case 'openai':
    default:
      return createOpenAiCompatibleAdapter({ ...config, type: 'openai' }, deps);
  }
}
