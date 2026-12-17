/**
 * OpenAI-compatible chat completions adapter for Alice (stream + normal + tools).
 * Supports OpenAI and Groq (OpenAI-compatible base URL).
 */

import OpenAI from "openai";
import { AppError } from "../../../shared";
import { buildModelParams } from "../lib/model-params";
import type { AiGptPort } from "../ports";
import type {
  GptCompleteTurnInput,
  GptGenerateInput,
  GptMessage,
  GptToolCall,
  GptUsage,
} from "../types";

export const GROQ_OPENAI_COMPAT_BASE_URL = "https://api.groq.com/openai/v1";
export const DEFAULT_OPENAI_MODEL = "gpt-6-luna";
export const DEFAULT_GROQ_MODEL = "openai/gpt-oss-120b";

export type OpenAiGptAdapterOptions = {
  apiKey: string;
  model?: string;
  /** OpenAI-compatible base URL (Groq: https://api.groq.com/openai/v1). */
  baseURL?: string;
  /** Used in error messages (openai | groq). */
  providerLabel?: string;
  maxTokens?: number;
  temperature?: number;
};

function toChatMessages(
  input: GptGenerateInput
): OpenAI.Chat.ChatCompletionMessageParam[] {
  const map = (message: GptMessage): OpenAI.Chat.ChatCompletionMessageParam => ({
    role: message.role as "system" | "assistant" | "user",
    content: message.content ?? "",
  });

  return [
    ...(input.conversation ?? []).map(map),
    ...(input.systemInstructions ?? []).map(map),
    { role: "user", content: input.prompt },
  ];
}

function toAgentMessages(
  messages: GptMessage[]
): OpenAI.Chat.ChatCompletionMessageParam[] {
  return messages.map((message) => {
    if (message.role === "tool") {
      return {
        role: "tool" as const,
        tool_call_id: message.tool_call_id ?? "",
        content: message.content ?? "",
      };
    }
    if (message.role === "assistant" && message.tool_calls?.length) {
      return {
        role: "assistant" as const,
        content: message.content ?? null,
        tool_calls: message.tool_calls.map((tc) => ({
          id: tc.id,
          type: "function" as const,
          function: {
            name: tc.function.name,
            arguments: tc.function.arguments,
          },
        })),
      };
    }
    return {
      role: message.role as "system" | "assistant" | "user",
      content: message.content ?? "",
    };
  });
}

function toUsage(usage: OpenAI.CompletionUsage | null | undefined): GptUsage | null {
  if (!usage) return null;
  return {
    promptTokens: usage.prompt_tokens ?? 0,
    completionTokens: usage.completion_tokens ?? 0,
    cachedTokens: usage.prompt_tokens_details?.cached_tokens ?? 0,
    reasoningTokens: usage.completion_tokens_details?.reasoning_tokens ?? 0,
  };
}

export function truncatedError(): AppError {
  return new AppError({
    message:
      "Alice's response was cut off because it reached the length limit. Please try again.",
    statusCode: 502,
    code: "AI_RESPONSE_TRUNCATED",
  });
}

function assertCompleteText(hasText: boolean, finishReason: string | null): void {
  if (finishReason === "length") throw truncatedError();
  if (!hasText) {
    throw new AppError({
      message: "Alice returned an empty response. Please try again.",
      statusCode: 502,
      code: "AI_EMPTY_RESPONSE",
    });
  }
}

export function mapProviderError(error: unknown, providerLabel: string): never {
  if (error instanceof AppError) throw error;
  const err = error as {
    status?: number;
    code?: string;
    message?: string;
    error?: { message?: string; code?: string };
  };
  const code = err.code ?? err.error?.code;
  const raw = err.error?.message ?? err.message ?? `${providerLabel} request failed`;
  const label = providerLabel === "groq" ? "Groq" : "OpenAI";

  if (code === "model_not_found" || /deprecated|model_not_found/i.test(raw)) {
    throw new AppError({
      message: `Alice model is unavailable for ${label}. Check OPEN_AI_MODEL / OPEN_AI_CHAT_MODEL / GROQ_MODEL.`,
      statusCode: 502,
      code: "AI_MODEL_UNAVAILABLE",
      cause: error,
    });
  }

  if (
    code === "insufficient_quota" ||
    code === "credit_balance_exhausted" ||
    /credit_balance_exhausted|insufficient_quota|billing/i.test(raw)
  ) {
    throw new AppError({
      message: `${label} billing/credits are exhausted for the configured API key.`,
      statusCode: 502,
      code: "AI_QUOTA_EXHAUSTED",
      cause: error,
    });
  }

  if (/Incorrect API key|invalid_api_key|authentication/i.test(raw)) {
    throw new AppError({
      message: `${label} API key is invalid. Update OPEN_AI_API_KEY or GROQ_API_KEY.`,
      statusCode: 502,
      code: "AI_INVALID_API_KEY",
      cause: error,
    });
  }

  throw new AppError({
    message: `Alice generation failed: ${raw}`,
    statusCode: typeof err.status === "number" && err.status >= 400 ? 502 : 500,
    code: "AI_PROVIDER_ERROR",
    cause: error,
  });
}

/** Provider error: the model called a tool although tool_choice was "none". */
export function isToolChoiceNoneViolation(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return /tool[_ ]choice is none/i.test(message) && /called a tool/i.test(message);
}

export function createOpenAiGptAdapter(
  options: OpenAiGptAdapterOptions
): AiGptPort {
  const providerLabel = options.providerLabel?.trim() || "openai";
  const client = new OpenAI({
    apiKey: options.apiKey,
    ...(options.baseURL?.trim()
      ? { baseURL: options.baseURL.trim() }
      : {}),
  });
  const model =
    options.model?.trim() ||
    (providerLabel === "groq" ? DEFAULT_GROQ_MODEL : DEFAULT_OPENAI_MODEL);
  const maxTokens = options.maxTokens ?? 2550;
  const temperature = options.temperature ?? 0.2;
  const modelParams = (input: { maxTokens?: number; temperature?: number }) =>
    buildModelParams({
      model,
      providerLabel,
      maxTokens: input.maxTokens ?? maxTokens,
      temperature: input.temperature ?? temperature,
    });

  return {
    async streamText(input, onChunk, signal) {
      try {
        const stream = await client.chat.completions.create(
          {
            model,
            messages: toChatMessages(input),
            ...modelParams({ maxTokens: input.maxTokens }),
            stream: true,
            stream_options: { include_usage: true },
          },
          { signal }
        );

        let hasText = false;
        let finishReason: string | null = null;
        for await (const part of stream) {
          if (signal?.aborted) break;
          // The last part carries the usage and no choices.
          const usage = toUsage(part.usage);
          if (usage) input.onUsage?.(usage);
          const choice = part.choices?.[0];
          finishReason = choice?.finish_reason ?? finishReason;
          const text = choice?.delta?.content ?? "";
          if (text.trim()) hasText = true;
          if (text) onChunk(text);
        }
        if (!signal?.aborted) assertCompleteText(hasText, finishReason);
      } catch (error) {
        if (signal?.aborted) return;
        mapProviderError(error, providerLabel);
      }
    },

    async generateText(input) {
      try {
        const completion = await client.chat.completions.create({
          model,
          messages: toChatMessages(input),
          ...modelParams({ maxTokens: input.maxTokens }),
        });
        const usage = toUsage(completion.usage);
        if (usage) input.onUsage?.(usage);
        const choice = completion.choices[0];
        const text = choice?.message?.content ?? "";
        assertCompleteText(Boolean(text.trim()), choice?.finish_reason ?? null);
        return text;
      } catch (error) {
        mapProviderError(error, providerLabel);
      }
    },

    async completeTurn(input: GptCompleteTurnInput, signal?: AbortSignal) {
      try {
        const request = (withTools: boolean) =>
          client.chat.completions.create(
            {
              model,
              messages: withTools
                ? toAgentMessages(input.messages)
                : [
                    ...toAgentMessages(input.messages),
                    {
                      role: "system" as const,
                      content: "Answer now from the information above. Do not call any more tools.",
                    },
                  ],
              ...modelParams(input),
              ...(withTools && input.tools?.length
                ? {
                    tools: input.tools,
                    tool_choice: input.toolChoice ?? "auto",
                  }
                : {}),
            },
            { signal }
          );
        let completion;
        try {
          completion = await request(true);
        } catch (error) {
          // Some providers (Groq) fail the request when the model calls a
          // tool despite tool_choice "none". The final answer turn then runs
          // once more without tools.
          if (input.toolChoice !== "none" || !isToolChoiceNoneViolation(error)) throw error;
          completion = await request(false);
        }

        const usage = toUsage(completion.usage);
        if (usage) input.onUsage?.(usage);
        const choice = completion.choices[0];
        const message = choice?.message;
        const toolCalls: GptToolCall[] = (message?.tool_calls ?? []).flatMap(
          (tc) =>
            "function" in tc
              ? [
                  {
                    id: tc.id,
                    type: "function" as const,
                    function: {
                      name: tc.function.name,
                      arguments: tc.function.arguments ?? "{}",
                    },
                  },
                ]
              : []
        );

        // Cut-off prose is still useful in chat; cut-off tool arguments or an
        // empty reply are not.
        if (
          choice?.finish_reason === "length" &&
          (toolCalls.length > 0 || !message?.content?.trim())
        ) {
          throw truncatedError();
        }

        return {
          content: message?.content ?? null,
          toolCalls,
          finishReason: choice?.finish_reason ?? null,
          usage,
        };
      } catch (error) {
        if (signal?.aborted) {
          return { content: null, toolCalls: [], finishReason: "abort" };
        }
        mapProviderError(error, providerLabel);
      }
    },
  };
}
