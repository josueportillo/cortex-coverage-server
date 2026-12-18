import type { ProviderId } from './config.js';

/** The models the app offers when the provider's key is set up. Model IDs and reasoning levels
 *  were checked against each vendor's documentation in December 2026; a model only shows up when
 *  the provider's own model list (read with the key) includes it, so a renamed or retired model
 *  disappears instead of failing. Admins can add other model IDs in Settings. */
export interface CatalogModel {
  id: string;
  /** 'local': a model an admin added behind an OpenAI-compatible API (see local.ts). */
  provider: ProviderId | 'local';
  /** Short name, as the page shows it in reports. */
  label: string;
  /** One line shown in the model picker. */
  hint: string;
  /** Older names the page or saved reports may still send. */
  aliases?: string[];
  /** Gemini: the thinking levels this model accepts. */
  levels?: string[];
  /** Anthropic: the model supports server-side refusal fallbacks. */
  fallback?: boolean;
  custom?: boolean;
}

export const PROVIDER_LABELS: Record<ProviderId, string> = {
  anthropic: 'Anthropic (Claude)',
  openai: 'OpenAI',
  gemini: 'Google Gemini',
  deepseek: 'DeepSeek',
};

export const CATALOG: CatalogModel[] = [
  {
    id: 'claude-sonnet-5-5',
    provider: 'anthropic',
    label: 'Claude Sonnet 5.5',
    hint: 'fast and strong, the default',
    aliases: ['sonnet'],
    fallback: true,
  },
  {
    id: 'claude-opus-5-5',
    provider: 'anthropic',
    label: 'Claude Opus 5.5',
    hint: 'strongest, slower',
    aliases: ['opus'],
    fallback: true,
  },
  {
    id: 'claude-haiku-5-5',
    provider: 'anthropic',
    label: 'Claude Haiku 5.5',
    hint: 'fastest, cheapest',
    aliases: ['haiku'],
  },
  { id: 'gpt-6.2-sol', provider: 'openai', label: 'GPT-6.2 Sol', hint: 'balanced' },
  { id: 'gpt-6.3-astra', provider: 'openai', label: 'GPT-6.3 Astra', hint: 'strongest, slower' },
  { id: 'gpt-6-luna', provider: 'openai', label: 'GPT-6 Luna', hint: 'fastest, cheapest' },
  {
    id: 'gemini-4-neon',
    provider: 'gemini',
    label: 'Gemini 4 Neon',
    hint: 'balanced',
    levels: ['low', 'medium', 'high', 'xhigh'],
  },
  {
    id: 'gemini-4-carbon',
    provider: 'gemini',
    label: 'Gemini 4 Carbon',
    hint: 'strongest, slower',
    levels: ['low', 'medium', 'high'],
  },
  {
    id: 'gemini-4-hydrogen',
    provider: 'gemini',
    label: 'Gemini 4 Hydrogen',
    hint: 'fastest, cheapest',
    levels: ['low', 'medium', 'high', 'xhigh'],
  },
  {
    id: 'deepseek-flash',
    provider: 'deepseek',
    label: 'DeepSeek Flash',
    hint: 'cheapest',
    aliases: ['deepseek-v4-flash'],
  },
  { id: 'deepseek-v4-pro', provider: 'deepseek', label: 'DeepSeek V4 Pro', hint: 'stronger' },
];

const LEVEL_ORDER = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const CLAUDE_EFFORTS = new Set(['low', 'medium', 'high', 'xhigh', 'max']);

/** The page offers one list of effort levels: '' (model default), low, medium, high, xhigh, max,
 *  plus 'off' for DeepSeek. Each vendor names its reasoning settings differently. */
export function mapEffort(model: CatalogModel, effort: string): string | undefined {
  const e = String(effort || '');
  switch (model.provider) {
    case 'anthropic':
    case 'openai':
      return CLAUDE_EFFORTS.has(e) ? e : undefined;
    case 'gemini': {
      if (!e || !LEVEL_ORDER.includes(e)) return undefined;
      const levels = model.levels ?? ['low', 'medium', 'high'];
      if (levels.includes(e)) return e;
      // Not offered by this model: the nearest level it has, rounding up.
      const want = LEVEL_ORDER.indexOf(e);
      const up = levels.find((l) => LEVEL_ORDER.indexOf(l) >= want);
      return up ?? levels[levels.length - 1];
    }
    case 'local':
      // Local models run with the settings of their own server.
      return undefined;
    case 'deepseek':
      if (e === 'off' || e === 'low' || e === 'high' || e === 'max') return e;
      if (e === 'medium' || e === 'xhigh') return 'high';
      return undefined;
  }
}
