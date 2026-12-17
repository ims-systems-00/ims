/** Daily ALICE limits, cost maths and usage counting (no model calls). */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import mongoose from "mongoose";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { costMicros, priceFor } from "../src/modules/ai/lib/model-prices";
import { createMeteredGpt } from "../src/modules/ai/lib/metered-gpt";
import { aiUsageContextMiddleware } from "../src/modules/ai/lib/usage-context";
import { NoOpAiContextAdapter, type AiGptPort } from "../src/modules/ai/ports";
import { getAiUsageModel } from "../src/modules/ai/repositories/ai-usage.model";
import { createAiChatThreadRepository } from "../src/modules/ai/repositories/ai-chat-thread.repository";
import { createAiBudget, type AiBudgetAlert } from "../src/modules/ai/services/ai-budget.service";
import { createAiChatService } from "../src/modules/ai/services/ai-chat.service";
import type { GptUsage } from "../src/modules/ai/types";
import type { Authorizer, SecurityIdentity } from "../src/security";
import { createMemoryMongo } from "./helpers/memory-mongo";

const ORG = "507f1f77bcf86cd799439012";
const USER = "507f1f77bcf86cd799439011";
const who = { userId: USER, organizationId: ORG };
const usd = (promptTokens: number): GptUsage => ({ promptTokens, completionTokens: 0 });
const gen = { prompt: "Hi", systemInstructions: [], conversation: [] };

describe("cost of a call", () => {
  it("uses the reported cache writes when the provider gives them", () => {
    // 1k stored at $2.50 and 1k plain at $2.00 per 1M.
    expect(costMicros("gpt-6.2-sol", { promptTokens: 2_000, cachedTokens: 0, cacheWriteTokens: 1_000, completionTokens: 0 })).toBe(4_500);
  });
  it("charges cached tokens at the cached rate", () => {
    // gpt-4o: 10k fresh at $2.50, 30k cached at $1.25, 1k out at $10 per 1M.
    expect(costMicros("gpt-4o", { promptTokens: 40_000, cachedTokens: 30_000, completionTokens: 1_000 })).toBe(25_000 + 37_500 + 10_000);
  });
  it("charges storing the prompt on newer models", () => {
    expect(costMicros("gpt-6.2-sol", { promptTokens: 1_000, cachedTokens: 0, completionTokens: 0 })).toBe(2_500);
    expect(costMicros("gpt-6.2-sol", { promptTokens: 1_000, cachedTokens: 1_000, completionTokens: 0 })).toBe(100);
  });
  it("reads dated snapshots and never underprices an unknown model", () => {
    expect(priceFor("gpt-4o-2024-11-20")).toEqual(priceFor("gpt-4o"));
    const unknown = priceFor("gpt-99-mystery");
    expect(unknown.known).toBe(false);
    for (const m of ["gpt-4o", "gpt-6.2-sol", "gpt-6.3-astra", "gpt-5.6-sol"])
      expect(unknown.price.output).toBeGreaterThanOrEqual(priceFor(m).price.output);
  });
});

describe("daily limits", () => {
  let server: MongoMemoryServer;
  const Usage = getAiUsageModel();
  beforeAll(async () => {
    server = await createMemoryMongo("ai_budget");
    await mongoose.connect(server.getUri("ai_budget"));
    await Usage.init();
  });
  afterAll(async () => {
    await mongoose.disconnect();
    await server.stop();
  });
  beforeEach(async () => {
    await Usage.deleteMany({});
  });

  const make = (limits = { user: 1, org: 2, global: 3 }, now = () => new Date("2026-12-17T10:00:00Z")) => {
    const alerts: AiBudgetAlert[] = [];
    return { alerts, budget: createAiBudget({ limits, now, onAlert: (a) => void alerts.push(a) }) };
  };
  // gpt-4o input: 400k tokens = $1.
  const spend = (budget: ReturnType<typeof make>["budget"], dollars: number, context = who) =>
    budget.add({ context, feature: "chat", model: "gpt-4o", usage: usd(dollars * 400_000) });

  it("warns once at 80%, then refuses at 100%", async () => {
    const { budget, alerts } = make();
    await spend(budget, 0.7);
    expect(alerts).toEqual([]);
    await spend(budget, 0.1);
    await spend(budget, 0.1);
    expect(alerts.map((a) => `${a.scope}:${a.level}`)).toEqual(["user:warning"]);
    await expect(budget.check(who)).resolves.toBeUndefined();
    await spend(budget, 0.1);
    await spend(budget, 0.1);
    expect(alerts.map((a) => `${a.scope}:${a.level}`)).toEqual(["user:warning", "user:blocked"]);
    await expect(budget.check(who)).rejects.toMatchObject({ statusCode: 429, code: "AI_DAILY_LIMIT" });
    // Someone else in the organisation still can.
    await expect(budget.check({ ...who, userId: "other" })).resolves.toBeUndefined();
  });

  it("refuses everyone in the organisation, then the whole platform", async () => {
    const { budget } = make({ user: 0, org: 1, global: 2 });
    await spend(budget, 1);
    await expect(budget.check({ userId: "new", organizationId: ORG })).rejects.toMatchObject({ code: "AI_DAILY_LIMIT" });
    await expect(budget.check({ organizationId: "another" })).resolves.toBeUndefined();
    await spend(budget, 1, { userId: "x", organizationId: "another" });
    await expect(budget.check({})).rejects.toMatchObject({ code: "AI_DAILY_LIMIT" });
  });

  it("counts parallel calls exactly and alerts once", async () => {
    const { budget, alerts } = make({ user: 1, org: 0, global: 0 });
    await Promise.all(Array.from({ length: 20 }, () => spend(budget, 0.045)));
    const row = await Usage.findOne({ scope: "user" }).lean();
    expect(row).toMatchObject({ calls: 20, costMicros: 900_000 });
    expect(alerts).toHaveLength(1);
  });

  it("starts again the next day, and 0 means no limit", async () => {
    let day = "2026-12-17T23:59:00Z";
    const { budget } = make(undefined, () => new Date(day));
    await spend(budget, 1);
    await expect(budget.check(who)).rejects.toBeTruthy();
    day = "2026-12-18T00:01:00Z";
    await expect(budget.check(who)).resolves.toBeUndefined();
    const off = make({ user: 0, org: 0, global: 0 }).budget;
    await spend(off, 100);
    await expect(off.check(who)).resolves.toBeUndefined();
  });

  it("a failed alert does not lose the count or the answer", async () => {
    const budget = createAiBudget({ limits: { user: 1, org: 0, global: 0 }, onAlert: () => Promise.reject(new Error("smtp")) });
    await expect(spend(budget, 1)).resolves.toBeUndefined();
    expect(await Usage.findOne({ scope: "user" }).lean()).toMatchObject({ costMicros: 1_000_000 });
  });

  const port = (over: Partial<AiGptPort> = {}): AiGptPort => ({
    async streamText(input, onChunk) {
      onChunk("x");
      input.onUsage?.(usd(400));
    },
    async generateText(input) {
      input.onUsage?.(usd(400));
      return "ok";
    },
    async completeTurn() {
      return { content: "ok", toolCalls: [], finishReason: "stop", usage: usd(400) };
    },
    ...over,
  });
  const asRequest = <T>(fn: () => Promise<T>) =>
    new Promise<T>((resolve, reject) =>
      aiUsageContextMiddleware()({ identity: { subjectId: USER, organizationId: ORG } } as never, {} as never, () => {
        fn().then(resolve, reject);
      })
    );

  it("counts every kind of call towards the request's user and organisation", async () => {
    const { budget } = make();
    const gpt = createMeteredGpt(port(), { budget, model: "gpt-4o", feature: "analysis" });
    await asRequest(async () => {
      await gpt.generateText(gen);
      await gpt.streamText(gen, () => undefined);
      await gpt.completeTurn({ messages: [] });
    });
    const rows = await Usage.find({}).lean();
    expect(rows.map((r) => [r.scope, r.scopeId, r.calls]).sort()).toEqual([["global", "all", 3], ["org", ORG, 3], ["user", USER, 3]]);
  });

  it("does not charge background work to the user whose request started it", async () => {
    const { budget } = make();
    const gpt = createMeteredGpt(port(), { budget, model: "gpt-4o", feature: "document_profiles", background: true });
    await asRequest(() => gpt.generateText({ ...gen, usageContext: { organizationId: "doc-org" } }));
    expect((await Usage.find({}).lean()).map((r) => `${r.scope}:${r.scopeId}`).sort()).toEqual(["global:all", "org:doc-org"]);
  });

  it("refuses a single call before the model is reached", async () => {
    const { budget } = make();
    await spend(budget, 1);
    const inner = port();
    const called = vi.spyOn(inner, "generateText");
    const gpt = createMeteredGpt(inner, { budget, model: "gpt-4o", feature: "analysis" });
    await expect(asRequest(() => gpt.generateText(gen))).rejects.toMatchObject({ code: "AI_DAILY_LIMIT" });
    expect(called).not.toHaveBeenCalled();
  });

  it("counts an unusable reply and estimates a stopped call", async () => {
    const { budget } = make();
    const stop = new AbortController();
    stop.abort();
    const gpt = createMeteredGpt(
      port({
        async generateText(input) {
          input.onUsage?.(usd(400));
          throw new Error("empty reply");
        },
        async completeTurn() {
          return { content: null, toolCalls: [], finishReason: "abort" };
        },
      }),
      { budget, model: "gpt-4o", feature: "chat" }
    );
    await expect(gpt.generateText(gen)).rejects.toThrow("empty reply");
    await gpt.completeTurn({ messages: [{ role: "user", content: "a".repeat(4_000) }] }, stop.signal);
    const row = await Usage.findOne({ scope: "global" }).lean();
    expect(row!.calls).toBe(2);
    expect(row!.promptTokens).toBeGreaterThan(1_400);
  });

  describe("chat", () => {
    const identity = { subjectId: USER, organizationId: ORG } as SecurityIdentity;
    const chat = (gpt: AiGptPort, budget: ReturnType<typeof make>["budget"], traces: Record<string, unknown>[] = []) =>
      createAiChatService({
        threads: createAiChatThreadRepository(),
        authorizer: { allow: async () => true } as unknown as Authorizer,
        gpt: createMeteredGpt(gpt, { budget, model: "gpt-4o", feature: "chat" }),
        context: new NoOpAiContextAdapter(),
        modelId: "gpt-4o",
        budget,
        traces: { record: async (t) => void traces.push(t) },
      });

    it("refuses a new message at the limit, before the model", async () => {
      const { budget } = make();
      await spend(budget, 1);
      const inner = port();
      const called = vi.spyOn(inner, "completeTurn");
      await expect(chat(inner, budget).streamChat(identity, { message: "Hello" }, () => undefined)).rejects.toMatchObject({
        code: "AI_DAILY_LIMIT",
      });
      expect(called).not.toHaveBeenCalled();
    });

    it("finishes an answer that crosses the limit part way", async () => {
      const { budget } = make({ user: 0, org: 0, global: 0.0001 });
      let n = 0;
      const events: string[] = [];
      const gpt = port({
        async completeTurn() {
          n += 1;
          return n === 1
            ? { content: null, toolCalls: [{ id: "a", type: "function", function: { name: "nope", arguments: "{}" } }], finishReason: "tool_calls", usage: usd(40_000) }
            : { content: "Done.", toolCalls: [], finishReason: "stop", usage: usd(40_000) };
        },
      });
      await chat(gpt, budget).streamChat(identity, { message: "Hello" }, (e) => events.push(e.type));
      expect(n).toBe(2);
      expect(events.at(-1)).toBe("done");
    });

    it("counts a reply that was paid for but cut off", async () => {
      const { budget } = make();
      const traces: Record<string, unknown>[] = [];
      const gpt = port({
        async completeTurn(input) {
          input.onUsage?.(usd(40_000));
          throw new Error("cut off");
        },
      });
      await expect(chat(gpt, budget, traces).streamChat(identity, { message: "Hello" }, () => undefined)).rejects.toThrow("cut off");
      expect(traces[0]).toMatchObject({ outcome: "failed", promptTokens: 40_000, costUsd: 0.1 });
      expect(await Usage.findOne({ scope: "user" }).lean()).toMatchObject({ calls: 1, costMicros: 100_000 });
    });

    it("records tokens and cost, also when a later round fails", async () => {
      const { budget } = make({ user: 0, org: 0, global: 0 });
      const traces: Record<string, unknown>[] = [];
      let n = 0;
      const gpt = port({
        async completeTurn() {
          n += 1;
          if (n === 2) throw new Error("provider down");
          return {
            content: null,
            toolCalls: [{ id: "a", type: "function", function: { name: "nope", arguments: "{}" } }],
            finishReason: "tool_calls",
            usage: { promptTokens: 1_000, completionTokens: 10, cachedTokens: 800 },
          };
        },
      });
      await expect(chat(gpt, budget, traces).streamChat(identity, { message: "Hello" }, () => undefined)).rejects.toThrow("provider down");
      expect(traces).toHaveLength(1);
      expect(traces[0]).toMatchObject({ outcome: "failed", promptTokens: 1_000, cachedTokens: 800, completionTokens: 10, costUsd: 0.0016 });
    });
  });
});
