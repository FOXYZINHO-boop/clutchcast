import type { TokenUsage } from './types.js';

export interface ModelPricing {
  /** USD per 1,000,000 uncached input tokens */
  inputPerMillion: number;
  /** USD per 1,000,000 output tokens */
  outputPerMillion: number;
  /** USD per 1,000,000 cache-read input tokens */
  cacheReadPerMillion: number;
  /** USD per 1,000,000 cache-creation input tokens */
  cacheWritePerMillion: number;
}

const PRICING_TABLE: Array<{ match: RegExp; pricing: ModelPricing }> = [
  // Anthropic Claude
  {
    match: /opus/i,
    pricing: {
      inputPerMillion: 15.0,
      outputPerMillion: 75.0,
      cacheReadPerMillion: 1.5,
      cacheWritePerMillion: 18.75,
    },
  },
  {
    match: /haiku/i,
    pricing: {
      inputPerMillion: 0.8,
      outputPerMillion: 4.0,
      cacheReadPerMillion: 0.08,
      cacheWritePerMillion: 1.0,
    },
  },
  {
    match: /sonnet/i,
    pricing: {
      inputPerMillion: 3.0,
      outputPerMillion: 15.0,
      cacheReadPerMillion: 0.3,
      cacheWritePerMillion: 3.75,
    },
  },
  // OpenAI / Codex
  {
    match: /\bo4-mini\b|codex-mini/i,
    pricing: {
      inputPerMillion: 1.1,
      outputPerMillion: 4.4,
      cacheReadPerMillion: 0.275,
      cacheWritePerMillion: 1.1,
    },
  },
  {
    match: /\bo3\b/i,
    pricing: {
      inputPerMillion: 2.0,
      outputPerMillion: 8.0,
      cacheReadPerMillion: 0.5,
      cacheWritePerMillion: 2.0,
    },
  },
  {
    match: /gpt-4o-mini/i,
    pricing: {
      inputPerMillion: 0.15,
      outputPerMillion: 0.6,
      cacheReadPerMillion: 0.075,
      cacheWritePerMillion: 0.15,
    },
  },
  {
    match: /gpt-4o|codex|gpt-5/i,
    pricing: {
      inputPerMillion: 2.5,
      outputPerMillion: 10.0,
      cacheReadPerMillion: 1.25,
      cacheWritePerMillion: 2.5,
    },
  },
  // Google Gemini
  {
    match: /gemini.*flash/i,
    pricing: {
      inputPerMillion: 0.15,
      outputPerMillion: 0.6,
      cacheReadPerMillion: 0.0375,
      cacheWritePerMillion: 0.15,
    },
  },
  {
    match: /gemini.*2\.5.*pro|gemini.*pro/i,
    pricing: {
      inputPerMillion: 1.25,
      outputPerMillion: 10.0,
      cacheReadPerMillion: 0.31,
      cacheWritePerMillion: 1.25,
    },
  },
  {
    match: /gemini/i,
    pricing: {
      inputPerMillion: 0.5,
      outputPerMillion: 2.0,
      cacheReadPerMillion: 0.125,
      cacheWritePerMillion: 0.5,
    },
  },
  // DeepSeek
  {
    match: /deepseek.*(?:r1|reasoner)/i,
    pricing: {
      inputPerMillion: 0.55,
      outputPerMillion: 2.19,
      cacheReadPerMillion: 0.14,
      cacheWritePerMillion: 0.55,
    },
  },
  {
    match: /deepseek/i,
    pricing: {
      inputPerMillion: 0.27,
      outputPerMillion: 1.1,
      cacheReadPerMillion: 0.07,
      cacheWritePerMillion: 0.27,
    },
  },
  // Cursor
  {
    match: /cursor/i,
    pricing: {
      inputPerMillion: 2.0,
      outputPerMillion: 10.0,
      cacheReadPerMillion: 0.25,
      cacheWritePerMillion: 2.5,
    },
  },
];

const DEFAULT_PRICING: ModelPricing = {
  inputPerMillion: 3.0,
  outputPerMillion: 15.0,
  cacheReadPerMillion: 0.3,
  cacheWritePerMillion: 3.75,
};

function safeNonNegative(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return value;
}

export function getModelPricing(model?: string): ModelPricing {
  if (!model) {
    return DEFAULT_PRICING;
  }
  for (const entry of PRICING_TABLE) {
    if (entry.match.test(model)) {
      return entry.pricing;
    }
  }
  return DEFAULT_PRICING;
}

/**
 * Computes USD cost separating uncached input, output, cache reads, and cache writes
 * so cached prompt reads are billed at discounted rates rather than full input rate.
 */
export function calculateTokenCostUsd(usage: TokenUsage, model?: string): number {
  const pricing = getModelPricing(model);
  const inputCost = (safeNonNegative(usage.input) / 1_000_000) * pricing.inputPerMillion;
  const outputCost = (safeNonNegative(usage.output) / 1_000_000) * pricing.outputPerMillion;
  const cacheReadCost =
    (safeNonNegative(usage.cacheRead) / 1_000_000) * pricing.cacheReadPerMillion;
  const cacheWriteCost =
    (safeNonNegative(usage.cacheWrite) / 1_000_000) * pricing.cacheWritePerMillion;

  const total = inputCost + outputCost + cacheReadCost + cacheWriteCost;
  return Math.round(total * 1_000_000) / 1_000_000;
}
