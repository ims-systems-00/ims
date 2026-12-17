import { beforeEach, describe, expect, it, vi } from "vitest";

const { create } = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock("openai", () => ({
  default: class {
    chat = { completions: { create } };
  },
}));

import { createOpenAiGptAdapter } from "../src/modules/ai/adapters/openai-gpt.adapter";
import { isReasoningModel } from "../src/modules/ai/lib/model-params";

const input = { prompt: "Hi", systemInstructions: [], conversation: [] };
const turn = { messages: [{ role: "user" as const, content: "Hi" }] };

function reply(content: string, finish_reason = "stop", tool_calls?: unknown[]) {
  create.mockImplementation(async (body: { stream?: boolean }) =>
    body.stream
      ? (async function* () {
          yield { choices: [{ delta: { content }, finish_reason: null }] };
          yield { choices: [{ delta: {}, finish_reason }] };
        })()
      : { choices: [{ message: { content, tool_calls }, finish_reason }] }
  );
}

const make = (model: string, providerLabel = "openai") =>
  createOpenAiGptAdapter({ apiKey: "test", model, providerLabel });

type Adapter = ReturnType<typeof make>;
const calls: Array<[string, (a: Adapter) => Promise<unknown>]> = [
  ["streamText", (a) => a.streamText(input, () => undefined)],
  ["generateText", (a) => a.generateText(input)],
  ["completeTurn", (a) => a.completeTurn(turn)],
];

beforeEach(() => {
  create.mockReset();
  reply("Hello");
});

describe.each(calls)("%s parameters", (_name, call) => {
  it("uses reasoning parameters for gpt-5-mini", async () => {
    await call(make("gpt-5-mini"));
    const body = create.mock.calls[0]![0];
    expect(body.max_completion_tokens).toBe(10_550);
    expect(body.reasoning_effort).toBe("low");
    expect(body).not.toHaveProperty("max_tokens");
    expect(body).not.toHaveProperty("temperature");
  });

  it.each([
    ["gpt-4o-mini", "openai"],
    ["openai/gpt-oss-120b", "groq"],
  ])("leaves %s unchanged", async (model, provider) => {
    await call(make(model, provider));
    const body = create.mock.calls[0]![0];
    expect(body).toMatchObject({ max_tokens: 2550, temperature: 0.2 });
    expect(body).not.toHaveProperty("max_completion_tokens");
    expect(body).not.toHaveProperty("reasoning_effort");
  });

  it("reports a reply that used its whole budget before any text", async () => {
    reply("", "length");
    await expect(call(make("gpt-5-mini"))).rejects.toMatchObject({
      code: "AI_RESPONSE_TRUNCATED",
    });
  });
});

describe("incomplete replies", () => {
  it.each(calls.slice(0, 2))("%s rejects cut-off and empty text", async (_n, call) => {
    reply("Half an ans", "length");
    await expect(call(make("gpt-5-mini"))).rejects.toMatchObject({
      code: "AI_RESPONSE_TRUNCATED",
    });
    reply("");
    await expect(call(make("gpt-5-mini"))).rejects.toMatchObject({
      code: "AI_EMPTY_RESPONSE",
    });
  });

  it("completeTurn keeps cut-off prose but rejects cut-off tool calls", async () => {
    reply("Half", "length");
    await expect(make("gpt-4o").completeTurn(turn)).resolves.toMatchObject({
      content: "Half",
    });
    reply("", "length", [{ id: "1", function: { name: "x", arguments: "{" } }]);
    await expect(make("gpt-4o").completeTurn(turn)).rejects.toMatchObject({
      code: "AI_RESPONSE_TRUNCATED",
    });
  });
});

it("recognises reasoning models", () => {
  for (const m of ["gpt-5", "gpt-5-mini", "gpt-5.1", "gpt-5-mini-2025-08-07", "o1", "o3", "o4-mini"])
    expect(isReasoningModel(m), m).toBe(true);
  for (const m of ["gpt-4o", "gpt-4.1", "gpt-5-chat-latest", "openai/gpt-oss-120b"])
    expect(isReasoningModel(m), m).toBe(false);
});

describe("final answer turn", () => {
  const tools = [{ type: "function" as const, function: { name: "search_documents", parameters: { type: "object" } } }];

  it("retries without tools when the provider rejects a tool call under tool_choice none", async () => {
    create
      .mockRejectedValueOnce(new Error("400 Tool choice is none, but model called a tool"))
      .mockResolvedValueOnce({ choices: [{ message: { content: "Here is the answer." }, finish_reason: "stop" }] });
    const result = await make("openai/gpt-oss-120b", "groq").completeTurn({ ...turn, tools, toolChoice: "none" });
    expect(result.content).toBe("Here is the answer.");
    const retry = create.mock.calls[1]![0];
    expect(retry).not.toHaveProperty("tools");
    expect(retry).not.toHaveProperty("tool_choice");
    expect(retry.messages.at(-1)).toMatchObject({ role: "system" });
  });

  it("does not retry other errors, or the same error when tools were allowed", async () => {
    create.mockRejectedValue(new Error("400 Tool choice is none, but model called a tool"));
    await expect(make("gpt-4o").completeTurn({ ...turn, tools, toolChoice: "auto" })).rejects.toBeTruthy();
    expect(create).toHaveBeenCalledTimes(1);
  });
});

describe("token usage", () => {
  const usage = {
    prompt_tokens: 900,
    completion_tokens: 50,
    prompt_tokens_details: { cached_tokens: 768 },
    completion_tokens_details: { reasoning_tokens: 20 },
  };
  const expected = { promptTokens: 900, completionTokens: 50, cachedTokens: 768, reasoningTokens: 20 };

  it("is reported by single, streamed and chat calls", async () => {
    create.mockImplementation(async (body: { stream?: boolean }) =>
      body.stream
        ? (async function* () {
            yield { choices: [{ delta: { content: "Hi" }, finish_reason: "stop" }] };
            yield { choices: [], usage };
          })()
        : { choices: [{ message: { content: "Hi" }, finish_reason: "stop" }], usage }
    );
    const seen: unknown[] = [];
    const onUsage = (u: unknown) => seen.push(u);
    await make("gpt-4o").generateText({ ...input, onUsage });
    await make("gpt-4o").streamText({ ...input, onUsage }, () => undefined);
    expect(seen).toEqual([expected, expected]);
    expect(create.mock.calls[1]![0].stream_options).toEqual({ include_usage: true });
    await expect(make("gpt-4o").completeTurn(turn)).resolves.toMatchObject({ usage: expected });
  });
});
