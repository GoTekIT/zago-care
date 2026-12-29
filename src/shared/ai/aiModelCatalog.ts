export type AIModelPlatform =
  | 'openai' | 'gemini' | 'claude' | 'deepseek' | 'grok'
  | 'mistral' | 'openrouter' | '9router' | 'plugin';

export interface AIModelOption {
  value: string;
  label: string;
}

/** Real production API model IDs. Keep provider API IDs exact. */
export const AI_MODEL_OPTIONS: Record<AIModelPlatform, AIModelOption[]> = {
  openai: [
    { value: 'gpt-4o-mini', label: 'GPT-4o Mini' },
    { value: 'gpt-4o', label: 'GPT-4o' },
    { value: 'gpt-4.1-mini', label: 'GPT-4.1 Mini' },
    { value: 'gpt-4.1', label: 'GPT-4.1' },
    { value: 'o4-mini', label: 'o4-mini' },
  ],
  gemini: [
    { value: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' },
    { value: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
    { value: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash' },
    { value: 'gemini-2.0-flash-lite', label: 'Gemini 2.0 Flash Lite' },
  ],
  claude: [
    { value: 'claude-sonnet-4-20250514', label: 'Claude Sonnet 4' },
    { value: 'claude-haiku-4-5-20251001', label: 'Claude Haiku 4.5' },
    { value: 'claude-3-5-sonnet-20241022', label: 'Claude 3.5 Sonnet' },
  ],
  deepseek: [
    { value: 'deepseek-chat', label: 'DeepSeek Chat' },
    { value: 'deepseek-reasoner', label: 'DeepSeek Reasoner' },
  ],
  grok: [
    { value: 'grok-3-mini', label: 'Grok 3 Mini' },
    { value: 'grok-3', label: 'Grok 3' },
  ],
  // Mistral and OpenRouter allow custom API model IDs; keep stable defaults.
  mistral: [
    { value: 'mistral-large-latest', label: 'Mistral Large' },
    { value: 'mistral-small-latest', label: 'Mistral Small' },
    { value: 'codestral-latest', label: 'Codestral' },
  ],
  openrouter: [
    { value: 'openrouter/auto', label: 'OpenRouter Auto' },
    { value: 'google/gemini-2.0-flash-exp:free', label: 'Gemini 2.0 Flash (Free)' },
    { value: 'openai/gpt-4o-mini', label: 'ChatGPT 4o-mini' },
    { value: 'anthropic/claude-3.5-sonnet', label: 'Claude 3.5 Sonnet' },
    { value: 'deepseek/deepseek-chat', label: 'DeepSeek Chat' },
  ],
  '9router': [],
  // Plugin providers list their own models at runtime (ai:pluginModels); empty model = provider default.
  plugin: [],
};

export const DEFAULT_AI_MODELS: Record<AIModelPlatform, string> = Object.fromEntries(
  Object.entries(AI_MODEL_OPTIONS).map(([platform, options]) => [platform, options[0]?.value || '']),
) as Record<AIModelPlatform, string>;

const LEGACY_MODEL_ALIASES: Record<string, string> = {
  // Map retired or synthetic placeholder IDs back to valid live API model IDs
  'gpt-5.6-luna': 'gpt-4o-mini', 'gpt-5.6-terra': 'gpt-4o-mini', 'gpt-5.6-sol': 'gpt-4o',
  'gpt-6-luna': 'gpt-4o-mini', 'gpt-6.1-sol': 'gpt-4o', 'gpt-6-astra': 'gpt-4o',
  'gpt-3.5-turbo': 'gpt-4o-mini',
  'gemini-3.7-flash': 'gemini-2.5-flash', 'gemini-3.6-flash': 'gemini-2.5-flash',
  'gemini-3.5-flash': 'gemini-2.5-flash', 'gemini-3.5-flash-lite': 'gemini-2.5-flash',
  'gemini-3.1-flash-lite': 'gemini-2.5-flash', 'gemini-3.1-pro-preview': 'gemini-2.5-pro',
  'gemini-pro': 'gemini-2.5-flash',
  'claude-sonnet-5': 'claude-sonnet-4-20250514', 'claude-sonnet-5-5': 'claude-sonnet-4-20250514',
  'claude-opus-5': 'claude-sonnet-4-20250514', 'claude-opus-5-5': 'claude-sonnet-4-20250514',
  'claude-fable-5': 'claude-haiku-4-5-20251001', 'claude-fable-5-1': 'claude-haiku-4-5-20251001',
  'claude-2': 'claude-sonnet-4-20250514', 'claude-instant-1': 'claude-haiku-4-5-20251001',
  'deepseek-flash': 'deepseek-chat', 'deepseek-v4-pro': 'deepseek-reasoner',
  'grok-4.6': 'grok-3-mini', 'grok-4.5': 'grok-3-mini', 'grok-4.3': 'grok-3-mini',
};

/** Human-readable model name from the catalog (e.g. "Claude Haiku 4.5"); models the user types in (OpenRouter / 9router) keep their id. */
export function aiModelLabel(platform: string | null | undefined, model: string | null | undefined): string {
  const id = String(model || '').trim();
  if (!id) return '';
  const options = AI_MODEL_OPTIONS[String(platform || '').toLowerCase() as AIModelPlatform] || [];
  return options.find(option => option.value === id)?.label || id;
}

export function normalizeAIModel(platform: string, requestedModel?: string | null): string {
  const normalizedPlatform = platform.toLowerCase() as AIModelPlatform;
  const requested = String(requestedModel || '').trim();
  // Plugin providers own their model ids (e.g. "claude-sonnet-5" may be valid there): no catalog aliases.
  if (normalizedPlatform === 'plugin') return requested;
  if (LEGACY_MODEL_ALIASES[requested] || LEGACY_MODEL_ALIASES[requested.toLowerCase()]) {
    return LEGACY_MODEL_ALIASES[requested] || LEGACY_MODEL_ALIASES[requested.toLowerCase()];
  }
  const supported = AI_MODEL_OPTIONS[normalizedPlatform];
  if (!supported) return requested;
  if (supported.some(option => option.value === requested)) return requested;
  // Proxy platforms deliberately allow models outside the curated list.
  if ((normalizedPlatform === 'openrouter' || normalizedPlatform === '9router') && requested) return requested;
  return DEFAULT_AI_MODELS[normalizedPlatform];
}
