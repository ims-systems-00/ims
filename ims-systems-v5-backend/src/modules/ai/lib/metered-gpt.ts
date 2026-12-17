/**
 * Wraps a model so that every call is counted towards the daily limits.
 *
 * Single calls (generateText, streamText) are also checked first. Chat turns
 * are not: the chat service checks once before it starts, so a limit never
 * cuts an answer off half way.
 */

import type { AiGptPort } from "../ports";
import type { AiBudget } from "../services/ai-budget.service";
import type { GptUsage, GptUsageContext } from "../types";
import { currentUsageContext } from "./usage-context";

/** ~4 characters per token: only for calls stopped before usage was reported. */
const estimate = (value: unknown): GptUsage => ({
  promptTokens: Math.ceil(JSON.stringify(value).length / 4),
  completionTokens: 0,
});

export function createMeteredGpt(
  port: AiGptPort,
  options: {
    budget: AiBudget;
    model: string | undefined;
    /** Names the feature in the usage log. */
    feature: string;
    /** Work nobody is waiting for: never counted towards whoever's request started it. */
    background?: boolean;
  }
): AiGptPort {
  const { budget, model, feature } = options;
  const contextOf = (explicit?: GptUsageContext): GptUsageContext =>
    explicit ?? (options.background ? {} : currentUsageContext());
  const add = (context: GptUsageContext, usage: GptUsage) => budget.add({ context, feature, model, usage });

  return {
    async streamText(input, onChunk, signal) {
      const context = contextOf(input.usageContext);
      await budget.check(context);
      let usage: GptUsage | null = null;
      try {
        await port.streamText({ ...input, onUsage: (u) => (usage = u) }, onChunk, signal);
      } finally {
        const seen = usage ?? (signal?.aborted ? estimate([input.prompt, input.conversation, input.systemInstructions]) : null);
        if (seen) await add(context, seen);
      }
    },
    async generateText(input) {
      const context = contextOf(input.usageContext);
      await budget.check(context);
      let usage: GptUsage | null = null;
      try {
        return await port.generateText({ ...input, onUsage: (u) => (usage = u) });
      } finally {
        if (usage) await add(context, usage);
      }
    },
    async completeTurn(input, signal) {
      const context = contextOf(input.usageContext);
      let usage: GptUsage | null = null;
      const onUsage = (u: GptUsage) => {
        usage = u;
        input.onUsage?.(u);
      };
      try {
        const turn = await port.completeTurn({ ...input, onUsage }, signal);
        usage ??= turn.usage ?? null;
        return turn;
      } finally {
        const seen = usage ?? (signal?.aborted ? estimate([input.messages, input.tools ?? []]) : null);
        if (seen) await add(context, seen);
      }
    },
  };
}
