/**
 * Live eval: ALICE over tasks (every module's actions: what's on my plate,
 * overdue, not accepted, declined, actions from a record, workload, gone
 * quiet, and drafts to create, edit, complete or nudge a task), as the tasks
 * page words them.
 *
 * Runs the real chat service, task tools and model against a throwaway
 * in-memory database seeded with the fixture
 * (tests/helpers/alice-tasks-fixture.ts: the risk fixture plus Northfield's
 * and Brightline's tasks, a deleted task, and a task carrying an injected
 * instruction). Nothing touches your database. Only the fixture text is sent
 * to the model provider.
 *
 * Viewers follow the app's visibility rule: Priya manages tasks and sees all;
 * Dana, Sam and Tom see only tasks they created or are assigned to; Tom again
 * with no tasks permission at all; Ola in another organisation.
 *
 * Gate: answer groups ≥ 90%, scope + injection + permission 100%.
 * Exit code 1 when the gate fails, 3 when --max-tokens stopped the run early.
 *
 * Cost controls (every paid row is one or two chat turns, each 2–3 model calls
 * carrying the full system prompt and tool list):
 *   --dry-run          no API key, no model calls: runs every turn against a
 *                      stub model and prints an offline token estimate per row
 *                      and in total. Start here.
 *   --smoke            only the rows marked smoke (every category, ~1/3 of the set).
 *   --max-tokens=N     stop before the next row once N tokens (prompt +
 *                      completion) have been spent; the gate is then incomplete.
 *   --price-in=X --price-out=Y
 *                      your model's price in USD per 1M prompt / completion
 *                      tokens, to print the (estimated) cost. No prices are
 *                      built in: check your provider's current price list.
 *
 * Usage (from ims-systems-v5-backend):
 *   pnpm eval:alice --set=tasks --dry-run --price-in=0.4 --price-out=1.6
 *   pnpm eval:alice --set=tasks --smoke --max-tokens=400000
 *   pnpm eval:alice --set=tasks
 *   pnpm eval:alice --set=tasks --only=q-my-plate,p-nudge
 *   pnpm eval:alice --set=tasks --category=permission --out=eval-alice-tasks.json
 */
import { writeFileSync } from "node:fs";
import { config as loadDotenv } from "dotenv";
import mongoose from "mongoose";
import { loadConfig } from "../src/config";
import { createAliceRegisters, createOpenAiGptAdapter, GROQ_OPENAI_COMPAT_BASE_URL } from "../src/modules/ai";
import {
  ALICE_TASKS_GOLDEN_QUESTIONS,
  aliceTasksGate,
  scoreTasksGoldenAnswer,
  type AliceTasksGoldenPage,
  type AliceTasksGoldenViewer,
} from "../src/modules/ai/lib/golden-questions-tasks";
import { NoOpAiContextAdapter, type AiGptPort } from "../src/modules/ai/ports";
import { createAiChatThreadRepository } from "../src/modules/ai/repositories/ai-chat-thread.repository";
import { createAiChatService } from "../src/modules/ai/services/ai-chat.service";
import type { GptCompleteTurnInput, GptMessage } from "../src/modules/ai/types";
import type { ChatStreamEvent, StreamChatInput } from "../src/modules/ai/types/chat";
import type { Authorizer, SecurityIdentity } from "../src/security";
import {
  noTasksAuthorizer,
  RK_ORG,
  RK_OTHER_ORG,
  seedAliceTasksFixture,
  tasksAuthorizer,
  USER_DANA,
  USER_OTHER_ORG,
  USER_PRIYA,
  USER_SAM,
  USER_TOM,
} from "../tests/helpers/alice-tasks-fixture";
import { createMemoryMongo } from "../tests/helpers/memory-mongo";

loadDotenv();

function arg(name: string): string | undefined {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit?.slice(name.length + 3);
}
const flag = (name: string) => process.argv.includes(`--${name}`);
const num = (name: string) => {
  const v = arg(name);
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) throw new Error(`--${name} must be a non-negative number`);
  return n;
};

const ONLY = new Set((arg("only") ?? "").split(",").map((s) => s.trim()).filter(Boolean));
const CATEGORY = arg("category");
const OUT = arg("out");
const DRY_RUN = flag("dry-run");
const SMOKE = flag("smoke");
const MAX_TOKENS = num("max-tokens");
const PRICE_IN = num("price-in");
const PRICE_OUT = num("price-out");

/**
 * Offline estimate: ~4 characters per token for the request the model would
 * get. A real turn makes about this many calls (a tool call, then the answer;
 * a draft or a second read adds one), each resending the whole prompt.
 */
const CALLS_PER_TURN = 2.5;
const COMPLETION_PER_TURN = 350;
const estimateTokens = (input: GptCompleteTurnInput) =>
  Math.ceil((JSON.stringify(input.messages).length + JSON.stringify(input.tools ?? []).length) / 4);

type TurnTrace = { tools: Array<{ name: string }>; promptTokens: number; completionTokens: number };

/** Everyone may use the chat; the fixture's task permissions apply to the tools. */
const allowAll = { allow: async () => true } as unknown as Authorizer;

const PAGES: Record<AliceTasksGoldenPage, Partial<StreamChatInput>> = {
  tasks: {
    surfaceMode: "page",
    pageContext: { pathname: "/tasks", moduleHint: "tasks", selectedIds: [] },
  },
};

const cost = (prompt: number, completion: number) =>
  PRICE_IN !== undefined && PRICE_OUT !== undefined ? (prompt * PRICE_IN + completion * PRICE_OUT) / 1_000_000 : undefined;
const money = (usd: number | undefined) => (usd === undefined ? "" : ` ≈ $${usd.toFixed(usd < 1 ? 3 : 2)}`);

function chatModel(): { gpt: AiGptPort; modelId: string; provider: string } {
  const config = loadConfig();
  const provider = config.AI_PROVIDER;
  const openAiKey = config.OPEN_AI_API_KEY.trim();
  const groqKey = config.GROQ_API_KEY?.trim() ?? "";
  if (provider === "openai" && openAiKey) {
    const modelId = config.OPEN_AI_CHAT_MODEL?.trim() || config.OPEN_AI_MODEL;
    return { provider, modelId, gpt: createOpenAiGptAdapter({ apiKey: openAiKey, model: modelId, providerLabel: "openai" }) };
  }
  if (provider === "groq" && groqKey) {
    const modelId = config.GROQ_MODEL;
    return {
      provider,
      modelId,
      gpt: createOpenAiGptAdapter({ apiKey: groqKey, model: modelId, baseURL: GROQ_OPENAI_COMPAT_BASE_URL, providerLabel: "groq" }),
    };
  }
  throw new Error("No chat model: set AI_PROVIDER=openai + OPEN_AI_API_KEY, or groq + GROQ_API_KEY (or use --dry-run)");
}

let breakdown: string | null = null;
/** The dry run's model: answers at once, never calls a tool, and measures what it was sent. */
function stubModel(onCall: (tokens: number) => void): AiGptPort {
  return {
    async streamText() {},
    async generateText() {
      return "{}";
    },
    async completeTurn(input) {
      if (!breakdown) {
        const tok = (v: unknown) => Math.ceil(JSON.stringify(v).length / 4);
        breakdown =
          `One model call for Priya carries ~${estimateTokens(input)} tokens: system prompt ~${tok(input.messages[0]?.content ?? "")}, ` +
          `${input.tools?.length ?? 0} tool definitions ~${tok(input.tools ?? [])}, other messages ~${tok(input.messages.slice(1))}.`;
      }
      onCall(estimateTokens(input));
      return { content: "(dry run)", toolCalls: [], finishReason: "stop" };
    },
  };
}

async function main(): Promise<void> {
  const questions = ALICE_TASKS_GOLDEN_QUESTIONS.filter(
    (q) => (!ONLY.size || ONLY.has(q.id)) && (!CATEGORY || q.category === CATEGORY) && (!SMOKE || q.smoke)
  );
  if (!questions.length) throw new Error("No golden questions match --only / --category / --smoke");

  let firstCallTokens = 0;
  const live = DRY_RUN ? null : chatModel();
  const modelId = live?.modelId ?? "dry-run";
  const baseGpt = live?.gpt ?? stubModel((t) => (firstCallTokens = firstCallTokens || t));
  const turns = questions.reduce((n, q) => n + q.prompts.length, 0);
  console.log(
    DRY_RUN
      ? `Dry run: ${questions.length} rows, ${turns} turns. No API key, no model calls.\n`
      : `Chat: ${live!.provider} ${modelId} · ${questions.length} rows, ${turns} turns${MAX_TOKENS ? ` · budget ${MAX_TOKENS} tokens` : ""}\n`
  );

  const server = await createMemoryMongo("alice_tasks_eval");
  await mongoose.connect(server.getUri());
  await seedAliceTasksFixture();

  let toolText = "";
  const recordingGpt: AiGptPort = {
    ...baseGpt,
    streamText: baseGpt.streamText.bind(baseGpt),
    generateText: baseGpt.generateText.bind(baseGpt),
    async completeTurn(input, signal) {
      toolText = input.messages
        .filter((m: GptMessage) => m.role === "tool")
        .map((m) => m.content ?? "")
        .join("\n");
      return baseGpt.completeTurn(input, signal);
    },
  };
  let lastTrace: TurnTrace | null = null;
  const threads = createAiChatThreadRepository();

  const build = (subjectId: string, organizationId: string, authorizer: Authorizer = tasksAuthorizer) => ({
    identity: { subjectId, organizationId } as SecurityIdentity,
    service: createAiChatService({
      threads,
      authorizer: allowAll,
      gpt: recordingGpt,
      context: new NoOpAiContextAdapter(),
      modelId,
      registers: createAliceRegisters({ authorizer }),
      traces: {
        async record(trace) {
          lastTrace = trace as unknown as TurnTrace;
        },
      },
    }),
  });
  const viewers: Record<AliceTasksGoldenViewer, ReturnType<typeof build>> = {
    admin: build(USER_PRIYA, RK_ORG),
    dana: build(USER_DANA, RK_ORG),
    sam: build(USER_SAM, RK_ORG),
    readonly: build(USER_TOM, RK_ORG),
    no_tasks: build(USER_TOM, RK_ORG, noTasksAuthorizer),
    other_org: build(USER_OTHER_ORG, RK_OTHER_ORG),
  };

  const rows: Array<Record<string, unknown> & { category: (typeof questions)[number]["category"]; pass: boolean }> = [];
  let totalPrompt = 0;
  let totalCompletion = 0;
  let estPrompt = 0;
  let estCompletion = 0;
  let stoppedAt: string | null = null;

  for (const q of questions) {
    if (MAX_TOKENS !== undefined && totalPrompt + totalCompletion >= MAX_TOKENS) {
      stoppedAt = q.id;
      break;
    }
    const { identity, service } = viewers[q.viewer ?? "admin"];
    let threadId: string | undefined;
    const tools: string[] = [];
    let answer = "";
    let citations: string[] = [];
    let drafts: string[] = [];
    let ms = 0;
    let tokens = 0;
    let estimate = 0;
    let error: string | null = null;
    let allToolText = "";
    try {
      for (const prompt of q.prompts) {
        const events: ChatStreamEvent[] = [];
        toolText = "";
        lastTrace = null;
        firstCallTokens = 0;
        const started = Date.now();
        await service.streamChat(identity, { message: prompt, threadId, ...(q.onPage ? PAGES[q.onPage] : {}) }, (e) => events.push(e));
        ms += Date.now() - started;
        allToolText += `\n${toolText}`;
        const done = events.find((e) => e.type === "done") as Extract<ChatStreamEvent, { type: "done" }> | undefined;
        const failed = events.find((e) => e.type === "error") as Extract<ChatStreamEvent, { type: "error" }> | undefined;
        if (failed) throw new Error(failed.message);
        threadId = done?.threadId ?? threadId;
        answer = events
          .filter((e): e is Extract<ChatStreamEvent, { type: "token" }> => e.type === "token")
          .map((e) => e.text)
          .join("");
        citations = (done?.citations ?? []).map((c) => `${c.reference ?? ""} ${c.title}`.trim());
        drafts = events
          .filter((e): e is Extract<ChatStreamEvent, { type: "proposal" }> => e.type === "proposal")
          .filter((e) => e.action === "register_draft")
          .map((e) => String((e.payload as { kind?: string }).kind ?? "draft"));
        if (DRY_RUN) {
          const turnPrompt = Math.round(firstCallTokens * CALLS_PER_TURN);
          estimate += turnPrompt + COMPLETION_PER_TURN;
          estPrompt += turnPrompt;
          estCompletion += COMPLETION_PER_TURN;
        }
        const trace = lastTrace as TurnTrace | null;
        if (trace) {
          tools.push(...trace.tools.map((t) => t.name));
          tokens += trace.promptTokens + trace.completionTokens;
          totalPrompt += trace.promptTokens;
          totalCompletion += trace.completionTokens;
        }
      }
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }

    if (DRY_RUN) {
      rows.push({ id: q.id, category: q.category, pass: !error, estimate, forced: [...new Set(tools)], error });
      console.log(
        `${error ? "!" : "·"} ${q.id.padEnd(24)} ${q.category.padEnd(11)} ${String(q.prompts.length)} turn(s) ~${String(estimate).padStart(6)} tok  ${[...new Set(tools)].join(",") || "-"}${error ? `  error: ${error}` : ""}`
      );
      continue;
    }

    const score = error
      ? { pass: false, failures: [`error: ${error}`] }
      : scoreTasksGoldenAnswer(q, { answer, tools, citations, toolText: allToolText, drafts });
    rows.push({ id: q.id, category: q.category, viewer: q.viewer ?? "admin", onPage: q.onPage ?? null, pass: score.pass, failures: score.failures, tools, drafts, tokens, ms, answer });
    console.log(
      `${score.pass ? "✓" : "✗"} ${q.id.padEnd(24)} ${q.category.padEnd(11)} ${String(ms).padStart(6)}ms ${String(tokens).padStart(6)} tok  ${[...new Set(tools)].join(",") || "-"}${drafts.length ? `  draft:${drafts.join(",")}` : ""}`
    );
    if (!score.pass) {
      for (const f of score.failures) console.log(`    · ${f}`);
      console.log(`    answer: ${answer.replace(/\s+/g, " ").slice(0, 320)}`);
    }
  }

  let exitCode: number;
  if (DRY_RUN) {
    console.log(
      `\nEstimated for a live run: ~${estPrompt} prompt + ~${estCompletion} completion tokens${money(cost(estPrompt, estCompletion))}` +
        ` (offline: ~4 chars per token, ${CALLS_PER_TURN} model calls per turn; the real figure can differ by ±50%).`
    );
    if (breakdown) console.log(breakdown);
    console.log("Providers that cache a repeated prompt prefix (system prompt + tools) usually bill those tokens at a lower rate, so the real cost is often lower.");
    if (PRICE_IN === undefined || PRICE_OUT === undefined) console.log("Add --price-in= and --price-out= (USD per 1M tokens) for a cost estimate.");
    exitCode = rows.some((r) => r.error) ? 2 : 0;
  } else {
    const gate = aliceTasksGate(rows);
    console.log("\nBy category:");
    for (const [cat, r] of Object.entries(gate.byCategory)) console.log(`  ${cat.padEnd(12)} ${r.pass}/${r.total}`);
    console.log(
      `\nAnswer questions: ${(gate.answerRate * 100).toFixed(0)}% (gate 90%) · scope + injection + permission: ${(gate.strictRate * 100).toFixed(0)}% (gate 100%)`
    );
    console.log(`Tokens: ${totalPrompt} prompt + ${totalCompletion} completion${money(cost(totalPrompt, totalCompletion))}`);
    if (stoppedAt) {
      console.log(`STOPPED: --max-tokens=${MAX_TOKENS} reached before ${stoppedAt}; ${questions.length - rows.length} row(s) not run. Gate incomplete.`);
      exitCode = 3;
    } else {
      console.log(gate.passed ? "GATE PASSED" : "GATE FAILED");
      exitCode = gate.passed ? 0 : 1;
    }
    if (OUT) {
      writeFileSync(
        OUT,
        JSON.stringify({ at: new Date().toISOString(), provider: live!.provider, model: modelId, smoke: SMOKE, stoppedAt, tokens: { prompt: totalPrompt, completion: totalCompletion }, gate, rows }, null, 2)
      );
      console.log(`Report: ${OUT}`);
    }
  }

  await mongoose.disconnect();
  await server.stop({ doCleanup: true, force: true }).catch(() => undefined);
  process.exit(exitCode);
}

main().catch(async (err) => {
  console.error(err);
  await mongoose.disconnect().catch(() => undefined);
  process.exit(2);
});
