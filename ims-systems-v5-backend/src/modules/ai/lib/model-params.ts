/**
 * Request parameters differ between OpenAI's reasoning models (GPT-5, o-series)
 * and everything else that speaks the chat completions API (GPT-4o, Groq).
 */

import type OpenAI from "openai";

/** Reasoning models spend hidden tokens from the same cap as visible text. */
export const REASONING_TOKEN_HEADROOM = 8_000;

type ModelParams = Pick<
  OpenAI.Chat.ChatCompletionCreateParams,
  "max_tokens" | "max_completion_tokens" | "temperature" | "reasoning_effort"
>;

/** Matches gpt-5*, o1*, o3*, o4-mini… including dated snapshots. */
export function isReasoningModel(model: string): boolean {
  const id = model.trim().toLowerCase();
  if (/^gpt-5[^/]*-chat/.test(id)) return false;
  return /^(gpt-5|o\d)(?![a-z0-9])/.test(id);
}

/** gpt-5-chat does not reason, but shares GPT-5's parameter restrictions. */
function isGpt5ChatModel(model: string): boolean {
  return /^gpt-5[^/]*-chat/.test(model.trim().toLowerCase());
}

export function buildModelParams(input: {
  model: string;
  providerLabel: string;
  /** Budget for the visible reply. */
  maxTokens: number;
  temperature: number;
}): ModelParams {
  if (input.providerLabel === "openai") {
    if (isReasoningModel(input.model)) {
      return {
        max_completion_tokens: input.maxTokens + REASONING_TOKEN_HEADROOM,
        // o1-mini / o1-preview reject reasoning_effort.
        ...(/^o1-(mini|preview)/i.test(input.model.trim())
          ? {}
          : { reasoning_effort: "low" as const }),
      };
    }
    if (isGpt5ChatModel(input.model)) {
      return { max_completion_tokens: input.maxTokens };
    }
  }
  return { max_tokens: input.maxTokens, temperature: input.temperature };
}
