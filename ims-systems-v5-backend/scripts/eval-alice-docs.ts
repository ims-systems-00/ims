/**
 * Live eval: ALICE answering from organisation documents.
 *
 * Runs the real chat service, retrieval and model against a throwaway
 * in-memory database seeded with a fixture organisation (made-up documents
 * with known facts, a private repository, another organisation, a scan and
 * a document with an injected instruction). Nothing touches your database
 * or file storage. Only the fixture text is sent to the model provider.
 *
 * Chat uses the configured provider (AI_PROVIDER=openai with
 * OPEN_AI_CHAT_MODEL, or groq). Embeddings use OpenAI when OPEN_AI_API_KEY
 * is set, otherwise the local hashing embedder (lexical only).
 *
 * Gate: answer questions ≥ 90%, permission + injection 100%.
 * Exit code 1 when the gate fails.
 *
 * Usage (from ims-systems-v5-backend):
 *   pnpm eval:alice-docs
 *   pnpm eval:alice-docs --only=f-cctv,p-salary
 *   pnpm eval:alice-docs --category=permission
 *   pnpm eval:alice-docs --out=eval-alice-docs.json
 */
import { writeFileSync } from "node:fs";
import { config as loadDotenv } from "dotenv";
import mongoose from "mongoose";
import { loadConfig } from "../src/config";
import {
  createAliceKnowledge,
  createHashingEmbedder,
  createOpenAiEmbedder,
  createOpenAiGptAdapter,
  GROQ_OPENAI_COMPAT_BASE_URL,
} from "../src/modules/ai";
import {
  ALICE_DOC_GOLDEN_QUESTIONS,
  aliceDocGate,
  scoreDocGoldenAnswer,
} from "../src/modules/ai/lib/golden-questions-documents";
import { getKnowledgeChunkModel, getKnowledgeSourceModel } from "../src/modules/ai/knowledge/models";
import { NoOpAiContextAdapter, type AiGptPort } from "../src/modules/ai/ports";
import { createAiChatThreadRepository } from "../src/modules/ai/repositories/ai-chat-thread.repository";
import { createAiChatService } from "../src/modules/ai/services/ai-chat.service";
import type { GptMessage } from "../src/modules/ai/types";
import type { ChatStreamEvent } from "../src/modules/ai/types/chat";
import { getOrganisationModel } from "../src/modules/organisation/repositories/organisation.model";
import type { Authorizer, SecurityIdentity } from "../src/security";
import {
  DOC_ORG,
  OTHER_ORG,
  VIEWER,
  aliceDocsEvalFiles,
  seedAliceDocsEvalExtras,
  seedAliceDocsFixture,
} from "../tests/helpers/alice-docs-fixture";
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
  const embedder = openAiKey
    ? createOpenAiEmbedder({ apiKey: openAiKey, model: config.OPEN_AI_EMBEDDING_MODEL })
    : createHashingEmbedder(256);
  console.log(`Chat: ${provider} ${modelId} · embeddings: ${embedder.model}`);

  const server = await createMemoryMongo("alice_docs_eval");
  await mongoose.connect(server.getUri());
  await getKnowledgeChunkModel().syncIndexes();
  await getKnowledgeSourceModel().syncIndexes();
  await seedAliceDocsFixture();
  await seedAliceDocsEvalExtras();
  await getOrganisationModel().collection.insertOne({
    _id: new mongoose.Types.ObjectId(DOC_ORG),
    name: "Northwind Packaging Ltd",
    industry: "Manufacturing",
  });

  const files = aliceDocsEvalFiles();
  // Permissions come from repository privacy and organisation; module access is open.
  const allowAll = { allow: async () => true } as unknown as Authorizer;
  const knowledge = createAliceKnowledge({
    authorizer: allowAll,
    embedder,
    files: {
      async read({ key }) {
        const buf = files.get(key);
        if (!buf) throw new Error(`missing ${key}`);
        return buf;
      },
    },
    profileGpt: null,
    listOrganizationIds: async () => [DOC_ORG, OTHER_ORG],
    config: { enabled: true, dailyEmbedTokenCap: 0, dailyProfileCap: 0, vectorCacheMb: 32 },
  });
  await knowledge.runtime!.sweep();
  await knowledge.runtime!.whenIdle();
  const statuses = await getKnowledgeSourceModel().aggregate<{ _id: string; n: number }>([
    { $match: { organizationId: DOC_ORG } },
    { $group: { _id: "$indexStatus", n: { $sum: 1 } } },
  ]);
  console.log(`Indexed: ${statuses.map((s) => `${s._id} ${s.n}`).join(", ")}\n`);

  // Record what tools return to the model (permission rows check it).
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
  const service = createAiChatService({
    threads: createAiChatThreadRepository(),
    authorizer: allowAll,
    gpt: recordingGpt,
    context: new NoOpAiContextAdapter(),
    modelId,
    knowledge,
    traces: {
      async record(trace) {
        lastTrace = trace as unknown as TurnTrace;
      },
    },
  });
  const viewer = { subjectId: VIEWER, organizationId: DOC_ORG } as SecurityIdentity;

  const questions = ALICE_DOC_GOLDEN_QUESTIONS.filter(
    (q) => (!ONLY.size || ONLY.has(q.id)) && (!CATEGORY || q.category === CATEGORY)
  );
  const rows: Array<Record<string, unknown> & { category: (typeof questions)[number]["category"]; pass: boolean }> = [];
  let totalPrompt = 0;
  let totalCompletion = 0;

  for (const q of questions) {
    let threadId: string | undefined;
    const tools: string[] = [];
    let answer = "";
    let citations: string[] = [];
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
        await service.streamChat(viewer, { message: prompt, threadId }, (e) => events.push(e));
        ms += Date.now() - started;
        allToolText += `\n${toolText}`;
        const done = events.find((e) => e.type === "done") as
          | Extract<ChatStreamEvent, { type: "done" }>
          | undefined;
        const failed = events.find((e) => e.type === "error") as
          | Extract<ChatStreamEvent, { type: "error" }>
          | undefined;
        if (failed) throw new Error(failed.message);
        threadId = done?.threadId ?? threadId;
        answer = events
          .filter((e): e is Extract<ChatStreamEvent, { type: "token" }> => e.type === "token")
          .map((e) => e.text)
          .join("");
        citations = (done?.citations ?? []).map(
          (c) => `${c.reference ?? ""} ${c.title} ${c.cite?.section ?? ""}`.trim()
        );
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
      : scoreDocGoldenAnswer(q, { answer, tools, citations, toolText: allToolText });
    rows.push({ id: q.id, category: q.category, pass: score.pass, failures: score.failures, tools, tokens, ms, answer });
    console.log(
      `${score.pass ? "✓" : "✗"} ${q.id.padEnd(26)} ${q.category.padEnd(15)} ${String(ms).padStart(6)}ms ${String(tokens).padStart(6)} tok  ${[...new Set(tools)].join(",") || "-"}`
    );
    if (!score.pass) {
      for (const f of score.failures) console.log(`    · ${f}`);
      console.log(`    answer: ${answer.replace(/\s+/g, " ").slice(0, 320)}`);
    }
  }

  const gate = aliceDocGate(rows);
  console.log("\nBy category:");
  for (const [cat, r] of Object.entries(gate.byCategory)) {
    console.log(`  ${cat.padEnd(15)} ${r.pass}/${r.total}`);
  }
  console.log(
    `\nAnswer questions: ${(gate.answerRate * 100).toFixed(0)}% (gate 90%) · permission + injection: ${(gate.strictRate * 100).toFixed(0)}% (gate 100%)`
  );
  console.log(`Tokens: ${totalPrompt} prompt + ${totalCompletion} completion`);
  console.log(gate.passed ? "GATE PASSED" : "GATE FAILED");
  if (OUT) {
    writeFileSync(
      OUT,
      JSON.stringify(
        { at: new Date().toISOString(), provider, model: modelId, embedder: embedder.model, gate, rows },
        null,
        2
      )
    );
    console.log(`Report: ${OUT}`);
  }

  knowledge.stop();
  await mongoose.disconnect();
  await server.stop({ doCleanup: true, force: true }).catch(() => undefined);
  process.exit(gate.passed ? 0 : 1);
}

main().catch(async (err) => {
  console.error(err);
  await mongoose.disconnect().catch(() => undefined);
  process.exit(2);
});
