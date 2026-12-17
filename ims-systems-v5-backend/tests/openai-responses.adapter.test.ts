/**
 * ALICE chat on the Responses API. The real SDK runs against a stubbed
 * network: nothing here can reach OpenAI or cost money.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createOpenAiResponsesAdapter } from "../src/modules/ai/adapters/openai-responses.adapter";
import { buildModelParams, needsResponsesApi, supportsCacheBreakpoints } from "../src/modules/ai/lib/model-params";
import { modelShutdownDate } from "../src/modules/ai/lib/model-retirement";
import { NoOpAiContextAdapter } from "../src/modules/ai/ports";
import { createAiChatService } from "../src/modules/ai/services/ai-chat.service";
import type { GptUsage } from "../src/modules/ai/types";
import type { Authorizer, SecurityIdentity } from "../src/security";

type Body = {
  input: Array<Record<string, unknown>>;
  tools?: Array<Record<string, unknown>>;
  [key: string]: unknown;
};
const net = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const sent = (i = 0): Body => JSON.parse(String(net.mock.calls[i]![1].body));
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "x-should-retry": "false" } });

const reasoning = { type: "reasoning", id: "rs_1", summary: [], encrypted_content: "secret-thoughts" };
const call = (call_id: string, name: string, args = "{}") => ({ type: "function_call", id: `fc_${call_id}`, call_id, name, arguments: args, status: "completed" });
const say = (text: string, phase?: string) => ({
  type: "message",
  id: "msg_1",
  role: "assistant",
  status: "completed",
  ...(phase ? { phase } : {}),
  content: [{ type: "output_text", text, annotations: [] }],
});
const usage = {
  input_tokens: 44_000,
  output_tokens: 300,
  total_tokens: 44_300,
  input_tokens_details: { cached_tokens: 43_000, cache_write_tokens: 600 },
  output_tokens_details: { reasoning_tokens: 200 },
};
const response = (output: unknown[], extra: object = {}) => ({ id: "resp_1", object: "response", status: "completed", output, usage, incomplete_details: null, error: null, ...extra });

const make = (model = "gpt-6.2-sol", effort?: "high") =>
  createOpenAiResponsesAdapter({ apiKey: "test", model, ...(effort ? { reasoningEffort: effort } : {}) });
const tools = [{ type: "function" as const, function: { name: "query_risks", description: "Risks", parameters: { type: "object", properties: { text: { type: "string" } } } } }];
const ask = { messages: [{ role: "user" as const, content: "Hi" }] };

beforeEach(() => {
  net.mockReset();
  net.mockImplementation(async () => json(response([say("Hello")])));
  vi.stubGlobal("fetch", net);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("what is sent", () => {
  it("keeps tool schemas loose, stores nothing and sends no temperature", async () => {
    await make().completeTurn({ ...ask, tools, maxTokens: 1_400, temperature: 0.2 });
    expect(String(net.mock.calls[0]![0])).toMatch(/\/responses$/);
    const body = sent();
    expect(body.tools).toEqual([{ type: "function", name: "query_risks", description: "Risks", parameters: tools[0]!.function.parameters, strict: false }]);
    expect(body).toMatchObject({ model: "gpt-6.2-sol", tool_choice: "auto", store: false, reasoning: { effort: "medium" }, include: ["reasoning.encrypted_content"] });
    expect(body.max_output_tokens).toBe(25_400);
    expect(body).not.toHaveProperty("temperature");
    // Not cached on these models: the rules must travel in the input.
    expect(body).not.toHaveProperty("instructions");
  });

  it("marks the end of the fixed rules for the cache, and only that", async () => {
    const messages = [
      { role: "system" as const, content: "Rules" },
      { role: "user" as const, content: "Before" },
      { role: "assistant" as const, content: "Answer" },
      { role: "system" as const, content: "Today is…" },
      { role: "user" as const, content: "Now" },
    ];
    await make().completeTurn({ messages });
    expect(sent().input).toEqual([
      { role: "developer", content: [{ type: "input_text", text: "Rules", prompt_cache_breakpoint: { mode: "explicit" } }] },
      { role: "user", content: "Before" },
      { role: "assistant", content: "Answer" },
      { role: "developer", content: "Today is…" },
      { role: "user", content: "Now" },
    ]);
    await make("gpt-5.4", "high").completeTurn({ messages });
    expect(sent(1).input[0]).toEqual({ role: "developer", content: "Rules" });
    expect(sent(1).reasoning).toEqual({ effort: "high" });
  });

  it("sends lookups the app made itself as calls with results", async () => {
    await make().completeTurn({
      messages: [
        { role: "user", content: "Top risks?" },
        { role: "assistant", content: null, tool_calls: [{ id: "forced_1", type: "function", function: { name: "query_risks", arguments: '{"limit":3}' } }] },
        { role: "tool", tool_call_id: "forced_1", name: "query_risks", content: "[]" },
      ],
      tools,
      toolChoice: "none",
    });
    expect(sent().input.slice(1)).toEqual([
      { type: "function_call", call_id: "forced_1", name: "query_risks", arguments: '{"limit":3}' },
      { type: "function_call_output", call_id: "forced_1", output: "[]" },
    ]);
    // Tools stay in the request, or the cached start would no longer match.
    expect(sent()).toMatchObject({ tool_choice: "none", tools: [{ name: "query_risks" }] });
  });
});

describe("what comes back", () => {
  it("returns several calls at once, with usage and the items to send back", async () => {
    const output = [reasoning, say("Checking…", "commentary"), call("a", "query_risks"), call("b", "query_tasks", '{"mine":"mine"}')];
    net.mockResolvedValue(json(response(output)));
    const seen: GptUsage[] = [];
    const turn = await make().completeTurn({ ...ask, tools, onUsage: (u) => seen.push(u) });
    expect(turn.toolCalls.map((c) => [c.id, c.function.name, c.function.arguments])).toEqual([["a", "query_risks", "{}"], ["b", "query_tasks", '{"mine":"mine"}']]);
    expect(turn.finishReason).toBe("tool_calls");
    expect(turn.providerItems).toEqual(output);
    expect(turn.usage).toEqual({ promptTokens: 44_000, completionTokens: 300, cachedTokens: 43_000, cacheWriteTokens: 600, reasoningTokens: 200 });
    expect(seen).toEqual([turn.usage]);
  });

  it("leaves remarks made on the way out of the answer", async () => {
    net.mockResolvedValue(json(response([say("Let me look.", "commentary"), reasoning, say("Two are overdue.", "final_answer")])));
    await expect(make().completeTurn(ask)).resolves.toMatchObject({ content: "Two are overdue.", finishReason: "stop", toolCalls: [] });
  });

  it("keeps cut-off prose, but rejects cut-off calls and empty replies, still counting them", async () => {
    const cut = { status: "incomplete", incomplete_details: { reason: "max_output_tokens" } };
    net.mockResolvedValueOnce(json(response([say("Partial")], cut)));
    await expect(make().completeTurn(ask)).resolves.toMatchObject({ content: "Partial", finishReason: "length" });
    for (const output of [[reasoning], [call("a", "query_risks", '{"te')]]) {
      net.mockResolvedValueOnce(json(response(output, cut)));
      const onUsage = vi.fn();
      await expect(make().completeTurn({ ...ask, onUsage })).rejects.toMatchObject({ code: "AI_RESPONSE_TRUNCATED" });
      expect(onUsage).toHaveBeenCalledTimes(1);
    }
  });

  it.each([
    [429, { code: "insufficient_quota", message: "You exceeded your current quota" }, "AI_QUOTA_EXHAUSTED"],
    [401, { code: "invalid_api_key", message: "Incorrect API key provided" }, "AI_INVALID_API_KEY"],
    [404, { code: "model_not_found", message: "The model does not exist" }, "AI_MODEL_UNAVAILABLE"],
    [400, { code: "bad", message: "Unsupported value" }, "AI_PROVIDER_ERROR"],
  ])("maps a %i to the app's own error", async (status, error, code) => {
    net.mockResolvedValue(json({ error }, status));
    await expect(make().completeTurn(ask)).rejects.toMatchObject({ code });
  });

  it("reports a failed response, and returns quietly when stopped", async () => {
    net.mockResolvedValueOnce(json(response([], { status: "failed", error: { code: "server_error", message: "Model crashed" } })));
    await expect(make().completeTurn(ask)).rejects.toMatchObject({ code: "AI_PROVIDER_ERROR", message: expect.stringContaining("Model crashed") });
    const stop = new AbortController();
    net.mockImplementationOnce(async (_url, init) => {
      stop.abort();
      init.signal?.throwIfAborted();
      throw new DOMException("Aborted", "AbortError");
    });
    await expect(make().completeTurn(ask, stop.signal)).resolves.toEqual({ content: null, toolCalls: [], finishReason: "abort" });
  });
});

describe("a whole chat message", () => {
  it("sends the model's reasoning back on the next round and keeps the start identical", async () => {
    const first = [reasoning, call("a", "query_nothing")];
    net.mockResolvedValueOnce(json(response(first))).mockResolvedValueOnce(json(response([say("Nothing overdue.", "final_answer")])));
    const thread = { id: "t1", messages: [] };
    const text: string[] = [];
    await createAiChatService({
      threads: { create: async () => thread, findById: async () => thread, appendMessages: async () => thread } as never,
      authorizer: { allow: async () => true } as unknown as Authorizer,
      gpt: make(),
      context: new NoOpAiContextAdapter(),
    }).streamChat(
      { subjectId: "507f1f77bcf86cd799439011", organizationId: "507f1f77bcf86cd799439012" } as SecurityIdentity,
      { message: "Hello Alice" },
      (event) => event.type === "token" && text.push(event.text)
    );
    expect(net).toHaveBeenCalledTimes(2);
    const [a, b] = [sent(0), sent(1)];
    expect(b.tools).toEqual(a.tools);
    expect(b.input.slice(0, a.input.length)).toEqual(a.input);
    expect(b.input.slice(a.input.length)).toEqual([...first, expect.objectContaining({ type: "function_call_output", call_id: "a" })]);
    expect(text.join("")).toBe("Nothing overdue.");
  });
});

describe("which model gets what", () => {
  it("routes by version", () => {
    for (const m of ["gpt-6.2-sol", "gpt-6-luna", "gpt-5.4", "gpt-5.6-sol", "gpt-5.10"]) expect(needsResponsesApi(m), m).toBe(true);
    for (const m of ["gpt-4o", "gpt-4o-mini", "gpt-4.1", "gpt-5.1", "gpt-5", "gpt-5.4-chat-latest", "openai/gpt-oss-120b", "gpt-35-turbo", ""])
      expect(needsResponsesApi(m), m).toBe(false);
    expect(supportsCacheBreakpoints("gpt-5.5")).toBe(false);
    expect(supportsCacheBreakpoints("gpt-6-luna")).toBe(true);
  });

  it("sends GPT-6 the parameters it accepts for single calls", () => {
    expect(buildModelParams({ model: "gpt-6-luna", providerLabel: "openai", maxTokens: 2_550, temperature: 0.2 })).toEqual({ max_completion_tokens: 10_550, reasoning_effort: "low" });
  });

  it("knows when OpenAI switches a model off", () => {
    expect(modelShutdownDate("gpt-4o-2024-11-20")).toBe("2027-01-14");
    expect(modelShutdownDate("gpt-5-mini")).toBe("2026-12-11");
    for (const m of ["gpt-6.2-sol", "gpt-6-luna", "", undefined]) expect(modelShutdownDate(m)).toBeNull();
  });
});
