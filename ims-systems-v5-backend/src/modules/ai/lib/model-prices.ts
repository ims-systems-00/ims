/**
 * What one model call costs, for the daily limits and the chat traces.
 *
 * USD per 1M tokens, standard tier, from OpenAI's price list on 2026-12-17
 * (https://developers.openai.com/api/docs/pricing.md). Check them when a
 * model changes: the limits are only as right as this table.
 */

import type { GptUsage } from "../types";

export type ModelPrice = {
  input: number;
  /** Input tokens read from the prompt cache. */
  cached: number;
  /** Input tokens not in the cache. Newer models charge more to store them. */
  cacheWrite?: number;
  output: number;
};

const PRICES: Record<string, ModelPrice> = {
  "gpt-4o": { input: 2.5, cached: 1.25, output: 10 },
  "gpt-4o-mini": { input: 0.15, cached: 0.075, output: 0.6 },
  "gpt-4.1": { input: 2, cached: 0.5, output: 8 },
  "gpt-4.1-mini": { input: 0.4, cached: 0.1, output: 1.6 },
  "gpt-5.1": { input: 1.25, cached: 0.125, output: 10 },
  "gpt-5.2": { input: 1.75, cached: 0.175, output: 14 },
  "gpt-5.4": { input: 2.5, cached: 0.25, output: 15 },
  "gpt-5.4-mini": { input: 0.75, cached: 0.075, output: 4.5 },
  "gpt-5.4-nano": { input: 0.2, cached: 0.02, output: 1.25 },
  "gpt-5.5": { input: 5, cached: 0.5, output: 30 },
  "gpt-5.6-luna": { input: 0.2, cached: 0.02, cacheWrite: 0.25, output: 1.2 },
  "gpt-5.6-terra": { input: 2, cached: 0.2, cacheWrite: 2.5, output: 12 },
  "gpt-5.6-sol": { input: 5, cached: 0.5, cacheWrite: 6.25, output: 30 },
  "gpt-6-luna": { input: 0.1, cached: 0.01, cacheWrite: 0.125, output: 0.5 },
  "gpt-6-sol": { input: 2, cached: 0.2, cacheWrite: 2.5, output: 10 },
  "gpt-6-astra": { input: 10, cached: 1, cacheWrite: 12.5, output: 50 },
  "gpt-6.1-terra": { input: 1, cached: 0.05, cacheWrite: 1.25, output: 5 },
  "gpt-6.1-sol": { input: 2, cached: 0.1, cacheWrite: 2.5, output: 10 },
  "gpt-6.2-sol": { input: 2, cached: 0.1, cacheWrite: 2.5, output: 10 },
  "gpt-6.2-astra": { input: 8, cached: 0.4, cacheWrite: 10, output: 40 },
  "gpt-6.3-astra": { input: 8, cached: 0.4, cacheWrite: 10, output: 40 },
  // Groq, local development only. Not checked against Groq's price list.
  "openai/gpt-oss-120b": { input: 0.15, cached: 0.075, output: 0.6 },
};

/** Used for a model that is not listed, so a limit is never too loose. */
const DEAREST = Object.values(PRICES).reduce((a, b) => (b.output > a.output ? b : a));

/** The price of a model, ignoring a dated snapshot suffix (gpt-4o-2024-11-20). */
export function priceFor(model: string | null | undefined): { price: ModelPrice; known: boolean } {
  const id = (model ?? "").trim().toLowerCase();
  const hit = PRICES[id] ?? PRICES[id.replace(/-\d{4}-\d{2}-\d{2}$/, "")];
  return hit ? { price: hit, known: true } : { price: DEAREST, known: false };
}

/** Cost in millionths of a dollar (whole numbers add up without drift). */
export function costMicros(model: string | null | undefined, usage: GptUsage): number {
  const { price } = priceFor(model);
  const cached = Math.min(usage.cachedTokens ?? 0, usage.promptTokens);
  const fresh = usage.promptTokens - cached;
  // Without a reported split, everything fresh is assumed to have been stored.
  const stored = Math.min(usage.cacheWriteTokens ?? fresh, fresh);
  // USD per 1M tokens is the same number as micro-dollars per token.
  return Math.ceil(
    stored * (price.cacheWrite ?? price.input) +
      (fresh - stored) * price.input +
      cached * price.cached +
      usage.completionTokens * price.output
  );
}
