import React from 'react';
import {
  ClaudeLogoIcon,
  CodexLogoIcon,
  DeepSeekLogoIcon,
  GeminiLogoIcon,
  LightningIcon,
  OpenAILogoIcon,
  OpenRouterLogoIcon,
  PluginIcon,
  RefreshIcon,
  ShuffleIcon,
} from '@/components/common/icons';
import { PLUGIN_AI_PLATFORM } from '../../../../shared/ai/pluginAiProvider';
import { tr } from '../../../../shared/i18n';

export interface AIPlatformMeta {
  label: string;
  color: string;
  icon: React.ReactNode;
}

/**
 * Short labels, colors and icons of the 8 AI platforms (same list as PLATFORMS in AIAssistantDetailPage) plus 'plugin',
 * an assistant served by an installed app.
 * Shared by the assistant cards (AI Assistant page, the All tab of Integrations) and the Assign-by-account popup.
 * Each place used to keep its own copy and was missing Mistral / 9Router / OpenRouter, so those platforms' cards showed the "OpenAI" label.
 */
export const AI_PLATFORM_META: Record<string, AIPlatformMeta> = {
  openai:     { label: 'OpenAI',     color: 'bg-emerald-600', icon: <OpenAILogoIcon className="w-4 h-4" /> },
  gemini:     { label: 'Gemini',     color: 'bg-blue-600',    icon: <GeminiLogoIcon className="w-4 h-4" /> },
  claude:     { label: 'Claude',     color: 'bg-amber-600',   icon: <ClaudeLogoIcon className="w-4 h-4" /> },
  deepseek:   { label: 'DeepSeek',   color: 'bg-purple-600',  icon: <DeepSeekLogoIcon className="w-4 h-4" /> },
  grok:       { label: 'Grok',       color: 'bg-orange-600',  icon: <LightningIcon className="w-4 h-4" /> },
  mistral:    { label: 'Mistral',    color: 'bg-sky-600',     icon: <RefreshIcon className="w-4 h-4" /> },
  '9router':  { label: '9Router',    color: 'bg-cyan-600',    icon: <ShuffleIcon className="w-4 h-4" /> },
  openrouter: { label: 'OpenRouter', color: 'bg-indigo-600',  icon: <OpenRouterLogoIcon className="w-4 h-4" /> },
  web_chatgpt: { label: 'ChatGPT (Login)', color: 'bg-emerald-600', icon: <OpenAILogoIcon className="w-4 h-4" /> },
  web_codex:   { label: 'Codex (Login)',   color: 'bg-slate-700',   icon: <CodexLogoIcon className="w-4 h-4" /> },
  web_claude:  { label: 'Claude (Login)',  color: 'bg-amber-600',   icon: <ClaudeLogoIcon className="w-4 h-4" /> },
  web_gemini:  { label: 'Gemini (Login)',  color: 'bg-blue-600',    icon: <GeminiLogoIcon className="w-4 h-4" /> },
  cli_codex:   { label: 'Codex CLI',       color: 'bg-slate-800',   icon: <CodexLogoIcon className="w-4 h-4" /> },
  cli_claude:  { label: 'Claude Code CLI', color: 'bg-amber-700',   icon: <ClaudeLogoIcon className="w-4 h-4" /> },
  cli_gemini:  { label: 'Gemini CLI',      color: 'bg-blue-700',    icon: <GeminiLogoIcon className="w-4 h-4" /> },
  // The label is the generic one; aiAssistantSubtitle swaps in the provider's own label when it is known.
  plugin:     { label: tr('Ứng dụng'), color: 'bg-teal-600', icon: <PluginIcon className="w-4 h-4" /> },
};

/** Unknown platforms (old builds, imported data) fall back to OpenAI as before. */
export function getAIPlatformMeta(platform?: string | null): AIPlatformMeta {
  return AI_PLATFORM_META[platform || ''] || AI_PLATFORM_META.openai;
}

/**
 * "Platform - model" line under an assistant's name on a card. An assistant served by an app shows the provider label when
 * it is known (`providerLabels`: provider ref → label); its empty model means the app's own default, which the line says
 * instead of ending in a dash.
 */
export function aiAssistantSubtitle(
  assistant: { platform?: string | null; model?: string | null; baseUrl?: string | null },
  providerLabels?: ReadonlyMap<string, string>,
): string {
  const meta = getAIPlatformMeta(assistant.platform);
  if (assistant.platform !== PLUGIN_AI_PLATFORM) return `${meta.label} - ${assistant.model ?? ''}`;
  return `${providerLabels?.get(assistant.baseUrl || '') || meta.label} - ${assistant.model || tr('Mặc định của ứng dụng')}`;
}
