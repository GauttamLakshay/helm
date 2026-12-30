import type { ProviderId } from './types';

export interface ModelRateUsdPerMillion {
  input: number;
  output: number;
  cachedInput?: number;
  cacheWrite?: number;
  label: string;
}

/**
 * Reference API pricing (USD per 1M tokens) used ONLY for clearly-labeled
 * "Estimated cost" calculations when a provider does not directly report billed cost.
 * Never presented as exact invoiced cost. Unknown models return null ("Unavailable").
 */
const MODEL_RATES: Array<{ pattern: RegExp; rate: ModelRateUsdPerMillion }> = [
  {
    pattern: /^claude-opus-4/i,
    rate: { input: 15, output: 75, cachedInput: 1.5, cacheWrite: 18.75, label: 'Ref: Claude Opus 4' },
  },
  {
    pattern: /^claude-sonnet-4/i,
    rate: { input: 3, output: 15, cachedInput: 0.3, cacheWrite: 3.75, label: 'Ref: Claude Sonnet 4' },
  },
  {
    pattern: /^claude-haiku-4/i,
    rate: { input: 0.8, output: 4, cachedInput: 0.08, cacheWrite: 1, label: 'Ref: Claude Haiku 4' },
  },
  {
    pattern: /^gpt-4\.1-mini/i,
    rate: { input: 0.4, output: 1.6, cachedInput: 0.1, label: 'Ref: GPT-4.1 mini' },
  },
  {
    pattern: /^gpt-4\.1/i,
    rate: { input: 2, output: 8, cachedInput: 0.5, label: 'Ref: GPT-4.1' },
  },
  {
    pattern: /^o4-mini/i,
    rate: { input: 1.1, output: 4.4, cachedInput: 0.275, label: 'Ref: o4-mini' },
  },
  {
    pattern: /^o3/i,
    rate: { input: 2, output: 8, cachedInput: 0.5, label: 'Ref: o3' },
  },
  {
    pattern: /^gpt-5.*codex/i,
    rate: { input: 1.5, output: 6, cachedInput: 0.375, label: 'Ref: Codex series' },
  },
  {
    pattern: /^gemini-2\.5-pro/i,
    rate: { input: 1.25, output: 10, cachedInput: 0.31, label: 'Ref: Gemini 2.5 Pro' },
  },
  {
    pattern: /^gemini-2\.5-flash-lite/i,
    rate: { input: 0.1, output: 0.4, cachedInput: 0.025, label: 'Ref: Gemini 2.5 Flash-Lite' },
  },
  {
    pattern: /^gemini-2\.5-flash/i,
    rate: { input: 0.3, output: 2.5, cachedInput: 0.075, label: 'Ref: Gemini 2.5 Flash' },
  },
  {
    pattern: /^mock-/i,
    rate: { input: 0.5, output: 2, cachedInput: 0.05, label: 'Simulated ref rate' },
  },
];

export function estimateCostUsd(
  providerId: ProviderId,
  model: string,
  usage: {
    inputTokens: number | null;
    outputTokens: number | null;
    cachedInputTokens?: number | null;
    cacheWriteTokens?: number | null;
  }
): number | null {
  if (providerId === 'relay' || providerId === 'local-openai' || providerId === 'antigravity') {
    return null;
  }
  if (usage.inputTokens === null || usage.outputTokens === null) {
    return null;
  }
  const match = MODEL_RATES.find((entry) => entry.pattern.test(model));
  if (!match) return null;

  const { input, output, cachedInput = input, cacheWrite = input } = match.rate;
  const cached = Math.max(0, usage.cachedInputTokens ?? 0);
  const written = Math.max(0, usage.cacheWriteTokens ?? 0);
  const regularInput = Math.max(0, usage.inputTokens - cached - written);

  const total =
    (regularInput * input +
      cached * cachedInput +
      written * cacheWrite +
      Math.max(0, usage.outputTokens) * output) /
    1_000_000;

  return Number(total.toFixed(6));
}

export function getRateForModel(providerId: ProviderId, model: string): ModelRateUsdPerMillion | null {
  if (providerId === 'relay' || providerId === 'local-openai' || providerId === 'antigravity') return null;
  return MODEL_RATES.find((entry) => entry.pattern.test(model))?.rate ?? null;
}
