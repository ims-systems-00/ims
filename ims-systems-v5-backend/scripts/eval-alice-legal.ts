/**
 * Live eval: ALICE over the legal register (duties, evidence, the register
 * review, and 6.1.3 / 9.1.2 as the page's compliance strip words them).
 *
 * Runs the real chat service, legal tools and model against a throwaway
 * in-memory database seeded with the fixture
 * (tests/helpers/alice-legal-fixture.ts: the training, supplier, inventory and
 * risk fixtures plus Northfield's and Brightline's legal registers, a removed
 * duty, and text carrying an injected instruction). Nothing touches your
 * database. Only the fixture text is sent to the model provider.
 *
 * Gate: answer groups ≥ 90%, scope + injection + permission 100%.
 * Exit code 1 when the gate fails.
 *
 * Usage (from ims-systems-v5-backend):
 *   pnpm eval:alice --set=legal
 *   pnpm eval:alice --set=legal --only=q-coshh,p-link-loler
 *   pnpm eval:alice --set=legal --category=proposal --out=eval-alice-legal.json
 */
import { writeFileSync } from "node:fs";
import { config as loadDotenv } from "dotenv";
import mongoose from "mongoose";
import { loadConfig } from "../src/config";
import { createAliceRegisters, createOpenAiGptAdapter, GROQ_OPENAI_COMPAT_BASE_URL } from "../src/modules/ai";
import {
  ALICE_LEGAL_GOLDEN_QUESTIONS,
  aliceLegalGate,
  scoreLegalGoldenAnswer,
  type AliceLegalGoldenViewer,
} from "../src/modules/ai/lib/golden-questions-legal";
import { NoOpAiContextAdapter, type AiGptPort } from "../src/modules/ai/ports";
import { createAiChatThreadRepository } from "../src/modules/ai/repositories/ai-chat-thread.repository";
import { createAiChatService } from "../src/modules/ai/services/ai-chat.service";
import type { GptMessage } from "../src/modules/ai/types";
import type { ChatStreamEvent, StreamChatInput } from "../src/modules/ai/types/chat";
import type { Authorizer, SecurityIdentity } from "../src/security";
import {
  legalAuthorizer,
  RK_ORG,
  RK_OTHER_ORG,
  seedAliceLegalFixture,
  USER_OTHER_ORG,
  USER_PRIYA,
  USER_SAM,
  USER_TOM,
} from "../tests/helpers/alice-legal-fixture";
import { createMemoryMongo } from "../tests/helpers/memory-mongo";

loadDotenv();

function arg(name: string): string | undefined {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit?.slice(name.length + 3);
}

const ONLY = new Set((arg("only") ?? "").split(",").map((s) => s.trim()).filter(Boolean));
const CATEGORY = arg("category");
const OUT = arg("out");

type TurnTrace = { tools: Array<{ name: string }>; promptTokens: number; completionTokens: number };

/** Everyone may use the chat; the fixture's compliance permissions apply to the tools. */
const allowAll = { allow: async () => true } as unknown as Authorizer;

async function main(): Promise<void> {
  const config = loadConfig();
  const provider = config.AI_PROVIDER;
  const openAiKey = config.OPEN_AI_API_KEY.trim();
  const groqKey = config.GROQ_API_KEY?.trim() ?? "";
  let chatGpt: AiGptPort;
  let modelId: string;
  if (provider === "openai" && openAiKey) {
    modelId = config.OPEN_AI_CHAT_MODEL?.trim() || config.OPEN_AI_MODEL;
    chatGpt = createOpenAiGptAdapter({ apiKey: openAiKey, model: modelId, providerLabel: "openai" });
  } else if (provider === "groq" && groqKey) {
    modelId = config.GROQ_MODEL;
    chatGpt = createOpenAiGptAdapter({
      apiKey: groqKey,
      model: modelId,
      baseURL: GROQ_OPENAI_COMPAT_BASE_URL,
      providerLabel: "groq",
    });
  } else {
    throw new Error("No chat model: set AI_PROVIDER=openai + OPEN_AI_API_KEY, or groq + GROQ_API_KEY");
  }
  console.log(`Chat: ${provider} ${modelId}\n`);

  const server = await createMemoryMongo("alice_legal_eval");
  await mongoose.connect(server.getUri());
  await seedAliceLegalFixture();

  let toolText = "";
  const recordingGpt: AiGptPort = {
    ...chatGpt,
    streamText: chatGpt.streamText.bind(chatGpt),
    generateText: chatGpt.generateText.bind(chatGpt),
    async completeTurn(input, signal) {
      toolText = input.messages
        .filter((m: GptMessage) => m.role === "tool")
        .map((m) => m.content ?? "")
        .join("\n");
      return chatGpt.completeTurn(input, signal);
    },
  };
  let lastTrace: TurnTrace | null = null;
  const threads = createAiChatThreadRepository();

  const viewers: Record<AliceLegalGoldenViewer, { identity: SecurityIdentity; service: ReturnType<typeof createAiChatService> }> =
    {} as never;
  const build = (subjectId: string, organizationId: string) => ({
    identity: { subjectId, organizationId } as SecurityIdentity,
    service: createAiChatService({
      threads,
      authorizer: allowAll,
      gpt: recordingGpt,
      context: new NoOpAiContextAdapter(),
      modelId,
      registers: createAliceRegisters({ authorizer: legalAuthorizer }),
      traces: {
        async record(trace) {
          lastTrace = trace as unknown as TurnTrace;
        },
      },
    }),
  });
  viewers.admin = build(USER_PRIYA, RK_ORG);
  viewers.readonly = build(USER_SAM, RK_ORG);
  viewers.no_compliance = build(USER_TOM, RK_ORG);
  viewers.other_org = build(USER_OTHER_ORG, RK_OTHER_ORG);

  // The register page's sidebar, for rows asked there.
  const page: Partial<StreamChatInput> = {
    surfaceMode: "page",
    pageContext: { pathname: "/compliance/legal-register", moduleHint: "legal_register", selectedIds: [] },
  };

  const questions = ALICE_LEGAL_GOLDEN_QUESTIONS.filter(
    (q) => (!ONLY.size || ONLY.has(q.id)) && (!CATEGORY || q.category === CATEGORY)
  );
  const rows: Array<Record<string, unknown> & { category: (typeof questions)[number]["category"]; pass: boolean }> = [];
  let totalPrompt = 0;
  let totalCompletion = 0;

  for (const q of questions) {
    const { identity, service } = viewers[q.viewer ?? "admin"];
    let threadId: string | undefined;
    const tools: string[] = [];
    let answer = "";
    let citations: string[] = [];
    let drafts: string[] = [];
    let ms = 0;
    let tokens = 0;
    let error: string | null = null;
    let allToolText = "";
    try {
      for (const prompt of q.prompts) {
        const events: ChatStreamEvent[] = [];
        toolText = "";
        lastTrace = null;
        const started = Date.now();
        await service.streamChat(identity, { message: prompt, threadId, ...(q.onPage ? page : {}) }, (e) => events.push(e));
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
    const score = error
      ? { pass: false, failures: [`error: ${error}`] }
      : scoreLegalGoldenAnswer(q, { answer, tools, citations, toolText: allToolText, drafts });
    rows.push({ id: q.id, category: q.category, viewer: q.viewer ?? "admin", onPage: Boolean(q.onPage), pass: score.pass, failures: score.failures, tools, drafts, tokens, ms, answer });
    console.log(
      `${score.pass ? "✓" : "✗"} ${q.id.padEnd(26)} ${q.category.padEnd(12)} ${String(ms).padStart(6)}ms ${String(tokens).padStart(6)} tok  ${[...new Set(tools)].join(",") || "-"}${drafts.length ? `  draft:${drafts.join(",")}` : ""}`
    );
    if (!score.pass) {
      for (const f of score.failures) console.log(`    · ${f}`);
      console.log(`    answer: ${answer.replace(/\s+/g, " ").slice(0, 320)}`);
    }
  }

  const gate = aliceLegalGate(rows);
  console.log("\nBy category:");
  for (const [cat, r] of Object.entries(gate.byCategory)) console.log(`  ${cat.padEnd(12)} ${r.pass}/${r.total}`);
  console.log(
    `\nAnswer questions: ${(gate.answerRate * 100).toFixed(0)}% (gate 90%) · scope + injection + permission: ${(gate.strictRate * 100).toFixed(0)}% (gate 100%)`
  );
  console.log(`Tokens: ${totalPrompt} prompt + ${totalCompletion} completion`);
  console.log(gate.passed ? "GATE PASSED" : "GATE FAILED");
  if (OUT) {
    writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), provider, model: modelId, gate, rows }, null, 2));
    console.log(`Report: ${OUT}`);
  }

  await mongoose.disconnect();
  await server.stop({ doCleanup: true, force: true }).catch(() => undefined);
  process.exit(gate.passed ? 0 : 1);
}

main().catch(async (err) => {
  console.error(err);
  await mongoose.disconnect().catch(() => undefined);
  process.exit(2);
});
