/**
 * ALICE chat on OpenAI's newer models (GPT-5.4 and later).
 *
 * These models only call tools with reasoning through the Responses API, so
 * chat turns go there. Single calls without tools keep using the chat
 * completions adapter. Nothing is stored at OpenAI (`store: false`): the
 * model's own output items, with its encrypted reasoning, are sent back on
 * the next round instead (`providerItems`).
 */

import OpenAI from "openai";
import { REASONING_TOKEN_HEADROOM, supportsCacheBreakpoints } from "../lib/model-params";
import type { AiGptPort } from "../ports";
import type { GptMessage, GptToolCall, GptToolDefinition, GptUsage } from "../types";
import { createOpenAiGptAdapter, mapProviderError, truncatedError } from "./openai-gpt.adapter";

type InputItem = OpenAI.Responses.ResponseInputItem;
type OutputItem = OpenAI.Responses.ResponseOutputItem;

export const CHAT_REASONING_EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export type ChatReasoningEffort = (typeof CHAT_REASONING_EFFORTS)[number];

/** More than for single calls: a chat turn may plan several lookups first. */
export const CHAT_REASONING_HEADROOM = 3 * REASONING_TOKEN_HEADROOM;

function toInput(messages: GptMessage[], cacheBreakpoints: boolean): InputItem[] {
  return messages.flatMap((message, index): InputItem[] => {
    const content = message.content ?? "";
    switch (message.role) {
      case "system":
        // Marks the end of the fixed rules, so that tools and rules are
        // stored, and found again by every later message in any conversation.
        return index === 0 && cacheBreakpoints
          ? [
              {
                role: "developer",
                content: [{ type: "input_text", text: content, prompt_cache_breakpoint: { mode: "explicit" } }],
              },
            ]
          : [{ role: "developer", content }];
      case "tool":
        return [{ type: "function_call_output", call_id: message.tool_call_id ?? "", output: content }];
      case "assistant":
        if (message.providerItems?.length) return message.providerItems as InputItem[];
        return [
          ...(content ? [{ role: "assistant" as const, content }] : []),
          ...(message.tool_calls ?? []).map((call) => ({
            type: "function_call" as const,
            call_id: call.id,
            name: call.function.name,
            arguments: call.function.arguments,
          })),
        ];
      default:
        return [{ role: "user", content }];
    }
  });
}

/** `strict: false` keeps tool schemas working as they do in chat completions. */
const toTool = (tool: GptToolDefinition): OpenAI.Responses.FunctionTool => ({
  type: "function",
  name: tool.function.name,
  description: tool.function.description,
  parameters: tool.function.parameters,
  strict: false,
});

/** The answer. Remarks made on the way to it ("commentary") are left out. */
function textOf(output: OutputItem[]): string | null {
  const messages = output.filter((item) => item.type === "message");
  const final = messages.filter((m) => m.phase === "final_answer");
  const text = (final.length ? final : messages)
    .flatMap((m) => m.content)
    .map((part) => (part.type === "output_text" ? part.text : part.refusal))
    .join("");
  return text || null;
}

function toUsage(usage: OpenAI.Responses.ResponseUsage | undefined): GptUsage | null {
  if (!usage) return null;
  return {
    promptTokens: usage.input_tokens,
    completionTokens: usage.output_tokens,
    cachedTokens: usage.input_tokens_details?.cached_tokens ?? 0,
    ...(usage.input_tokens_details?.cache_write_tokens === undefined
      ? {}
      : { cacheWriteTokens: usage.input_tokens_details.cache_write_tokens }),
    reasoningTokens: usage.output_tokens_details?.reasoning_tokens ?? 0,
  };
}

export function createOpenAiResponsesAdapter(options: {
  apiKey: string;
  model: string;
  reasoningEffort?: ChatReasoningEffort;
}): AiGptPort {
  const model = options.model.trim();
  const client = new OpenAI({ apiKey: options.apiKey });
  const single = createOpenAiGptAdapter({ apiKey: options.apiKey, model, providerLabel: "openai" });

  return {
    streamText: single.streamText,
    generateText: single.generateText,

    async completeTurn(input, signal) {
      try {
        const response = await client.responses.create(
          {
            model,
            input: toInput(input.messages, supportsCacheBreakpoints(model)),
            ...(input.tools?.length
              ? { tools: input.tools.map(toTool), tool_choice: input.toolChoice ?? "auto" }
              : {}),
            max_output_tokens: (input.maxTokens ?? 2550) + CHAT_REASONING_HEADROOM,
            reasoning: { effort: options.reasoningEffort ?? "medium" },
            store: false,
            include: ["reasoning.encrypted_content"],
          },
          { signal }
        );
        const usage = toUsage(response.usage);
        if (usage) input.onUsage?.(usage);
        if (response.status === "failed") throw response.error ?? new Error("The response failed");

        const output = response.output ?? [];
        const content = textOf(output);
        const toolCalls: GptToolCall[] = output.flatMap((item) =>
          item.type === "function_call"
            ? [
                {
                  id: item.call_id,
                  type: "function" as const,
                  function: { name: item.name, arguments: item.arguments || "{}" },
                },
              ]
            : []
        );
        const cutOff = response.incomplete_details?.reason === "max_output_tokens";
        // As in chat completions: cut-off prose is still useful, cut-off tool
        // arguments or an empty reply are not.
        if (cutOff && (toolCalls.length > 0 || !content?.trim())) throw truncatedError();

        return {
          content,
          toolCalls,
          finishReason: cutOff
            ? "length"
            : (response.incomplete_details?.reason ?? (toolCalls.length ? "tool_calls" : "stop")),
          usage,
          providerItems: output,
        };
      } catch (error) {
        if (signal?.aborted) return { content: null, toolCalls: [], finishReason: "abort" };
        mapProviderError(error, "openai");
      }
    },
  };
}
