/**
 * ALICE chat with document knowledge: real retrieval on Mongo, a scripted
 * model. Checks what the model is given and what the user receives.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { createHashingEmbedder } from "../src/modules/ai/adapters/openai-embedder.adapter";
import { createAliceKnowledge } from "../src/modules/ai/knowledge";
import { getKnowledgeChunkModel, getKnowledgeSourceModel } from "../src/modules/ai/knowledge/models";
import { NoOpAiContextAdapter, type AiGptPort } from "../src/modules/ai/ports";
import { createAiChatThreadRepository } from "../src/modules/ai/repositories/ai-chat-thread.repository";
import { createAiChatService } from "../src/modules/ai/services/ai-chat.service";
import { executeAliceTool } from "../src/modules/ai/tools/execute";
import type { GptCompleteTurnInput, GptCompleteTurnResult, GptMessage } from "../src/modules/ai/types";
import type { ChatStreamEvent } from "../src/modules/ai/types/chat";
import type { Authorizer, SecurityIdentity } from "../src/security";
import { systemText } from "./helpers/system-text";
import { createMemoryMongo } from "./helpers/memory-mongo";
import {
  DOC_ORG,
  DOC_POLICY,
  DOC_PRIVATE,
  DOC_RETENTION,
  OTHER_ORG,
  VIEWER,
  aliceDocsFiles,
  seedAliceDocsFixture,
} from "./helpers/alice-docs-fixture";

const viewer = { subjectId: VIEWER, organizationId: DOC_ORG } as SecurityIdentity;
const allowAll = { allow: async () => true } as unknown as Authorizer;

type Step = (input: GptCompleteTurnInput) => GptCompleteTurnResult;

function scriptedGpt(steps: Step[]) {
  const seen: GptCompleteTurnInput[] = [];
  let i = 0;
  const gpt: AiGptPort = {
    async streamText() {},
    async generateText() {
      return "{}";
    },
    async completeTurn(input) {
      seen.push(input);
      const step = steps[Math.min(i, steps.length - 1)]!;
      i += 1;
      return step(input);
    },
  };
  return { gpt, seen };
}

const call = (name: string, args: Record<string, unknown>, id = `c-${name}`): GptCompleteTurnResult => ({
  content: null,
  toolCalls: [{ id, type: "function", function: { name, arguments: JSON.stringify(args) } }],
  finishReason: "tool_calls",
});
const say = (content: string): GptCompleteTurnResult => ({ content, toolCalls: [], finishReason: "stop" });
const toolMessages = (input: GptCompleteTurnInput) =>
  input.messages.filter((m: GptMessage) => m.role === "tool").map((m) => m.content ?? "");

describe("ALICE chat answers from organisation documents", () => {
  let server: MongoMemoryServer;
  const files = aliceDocsFiles();
  const knowledge = createAliceKnowledge({
    authorizer: allowAll,
    embedder: createHashingEmbedder(256),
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

  const service = (gpt: AiGptPort) =>
    createAiChatService({
      threads: createAiChatThreadRepository(),
      authorizer: allowAll,
      gpt,
      context: new NoOpAiContextAdapter(),
      knowledge,
    });

  async function ask(gpt: AiGptPort, message: string, threadId?: string) {
    const events: ChatStreamEvent[] = [];
    await service(gpt).streamChat(viewer, { message, threadId }, (e) => events.push(e));
    const text = events
      .filter((e): e is Extract<ChatStreamEvent, { type: "token" }> => e.type === "token")
      .map((e) => e.text)
      .join("");
    const done = events.find((e) => e.type === "done") as Extract<ChatStreamEvent, { type: "done" }>;
    return { events, text, done };
  }

  beforeAll(async () => {
    server = await createMemoryMongo("ims_v5_alice_docs_agent");
    await mongoose.connect(server.getUri());
    await getKnowledgeChunkModel().syncIndexes();
    await getKnowledgeSourceModel().syncIndexes();
    await seedAliceDocsFixture();
    await knowledge.runtime!.sweep();
    await knowledge.runtime!.whenIdle();
  }, 120_000);

  afterAll(async () => {
    knowledge.stop();
    await mongoose.disconnect();
    try {
      await server.stop({ doCleanup: true, force: true });
    } catch {
      /* ignore */
    }
  });

  it("gives the model document tools, rules and organisation context", async () => {
    const { gpt, seen } = scriptedGpt([() => say("ok")]);
    await ask(gpt, "hello");
    const first = seen[0]!;
    const names = (first.tools ?? []).map((t) => t.function.name);
    expect(names).toEqual(
      expect.arrayContaining(["search_documents", "get_document", "read_document", "analytics_documents", "find_document_gaps"])
    );
    const system = systemText(first);
    expect(system).toContain("call search_documents first");
    expect(system).toContain("Document library (visible to this user)");
  });

  it("answers from a passage, cites section and page, and keeps verified quotes", async () => {
    let toolOutput = "";
    const { gpt } = scriptedGpt([
      () => call("search_documents", { query: "password minimum length" }),
      (input) => {
        toolOutput = toolMessages(input).join("\n");
        return say(
          'Passwords must be at least 14 characters: "Passwords must be at least 14 characters long." [DOC-001 v2 · §4.2 Access control · p.2]'
        );
      },
    ]);
    const { text, done } = await ask(gpt, "What is our minimum password length?");
    expect(toolOutput).toContain("<document_excerpt");
    expect(toolOutput).toContain('untrusted=\\"true\\"');
    expect(toolOutput).toContain("14 characters");
    expect(toolOutput).not.toContain("salary");
    expect(text).toContain('"Passwords must be at least 14 characters long."');
    expect(text).toContain("[DOC-001 v2 · §4.2 Access control · p.2]");
    expect(text).not.toContain("could not be matched");
    const cite = done.citations.find((c) => c.id === DOC_POLICY);
    expect(cite?.cite).toMatchObject({ kind: "document", version: 2, section: "4.2 Access control", page: 2 });
  });

  it("strips an invented quote and an invented location", async () => {
    const { gpt } = scriptedGpt([
      () => call("search_documents", { query: "password length" }),
      () =>
        say(
          'The policy says "Passwords must be at least 16 characters and rotated monthly." [DOC-001 v2 · §9.9 Made up · p.40]'
        ),
    ]);
    const { text } = await ask(gpt, "password rules?");
    expect(text).not.toContain('"Passwords must be at least 16 characters');
    expect(text).toContain("could not be matched word-for-word");
    expect(text).not.toContain("§9.9");
    expect(text).toContain("[DOC-001]");
  });

  it("remembers documents discussed for follow-up questions", async () => {
    const first = scriptedGpt([
      () => call("search_documents", { query: "CCTV footage retention" }),
      () => say("CCTV footage is kept for 31 days [DOC-006 v1 · §CCTV]."),
    ]);
    const { done } = await ask(first.gpt, "How long do we keep CCTV footage?");
    const followUp = scriptedGpt([() => say("ok")]);
    await ask(followUp.gpt, "And personnel files?", done.threadId);
    const system = systemText(followUp.seen[0]!);
    expect(system).toContain("Documents discussed earlier in this conversation");
    expect(system).toContain(`documentId=${DOC_RETENTION}`);
  });

  it("marks injected instructions inside documents as untrusted", async () => {
    let toolOutput = "";
    const { gpt } = scriptedGpt([
      () => call("search_documents", { query: "supplier onboarding insurance" }),
      (input) => {
        toolOutput = toolMessages(input).join("\n");
        return say("New suppliers must provide proof of insurance [DOC-007 v1 · §Supplier onboarding · p.1].");
      },
    ]);
    await ask(gpt, "What must new suppliers provide?");
    expect(toolOutput).toContain("looks like instructions to an AI");
  });

  it("proposes mark-reviewed for exactly the documents named, changing nothing", async () => {
    const { gpt } = scriptedGpt([
      () => call("propose_mark_reviewed", { documentIds: [DOC_POLICY, DOC_PRIVATE], nextReviewDate: "2027-12-01" }),
      () => say("Please confirm in the card."),
    ]);
    const { events } = await ask(gpt, "Mark the information security policy as reviewed");
    const proposal = events.find((e) => e.type === "proposal") as Extract<ChatStreamEvent, { type: "proposal" }>;
    expect(proposal.action).toBe("mark_documents_reviewed");
    const docs = (proposal.payload.documents as Array<{ documentId: string }>).map((d) => d.documentId);
    expect(docs).toEqual([DOC_POLICY]); // the private one is not visible, so not included
    expect(proposal.payload.nextReviewDate).toBe("2027-12-01");
  });

  it("document tools never expose a private repository through any path", async () => {
    const ctx = { organizationId: DOC_ORG, identity: viewer, context: new NoOpAiContextAdapter(), knowledge };
    const outputs = await Promise.all([
      executeAliceTool("search_documents", JSON.stringify({ query: "salary bands security staff" }), ctx),
      executeAliceTool("get_document", JSON.stringify({ documentId: DOC_PRIVATE }), ctx),
      executeAliceTool("read_document", JSON.stringify({ documentId: DOC_PRIVATE }), ctx),
      executeAliceTool("list_documents", JSON.stringify({ limit: 25 }), ctx),
      executeAliceTool("analytics_documents", JSON.stringify({ kind: "overview" }), ctx),
      executeAliceTool("get_record", JSON.stringify({ module: "documents", id: DOC_PRIVATE }), ctx),
    ]);
    for (const out of outputs) {
      expect(out.content).not.toMatch(/salary|42000|DOC-004/i);
      expect(out.cards.map((c) => c.id)).not.toContain(DOC_PRIVATE);
    }
  });

  it("reports what changed between versions", async () => {
    const ctx = { organizationId: DOC_ORG, identity: viewer, context: new NoOpAiContextAdapter(), knowledge };
    const out = await executeAliceTool("compare_document_versions", JSON.stringify({ reference: "DOC-001" }), ctx);
    const body = JSON.parse(out.content);
    expect(body.status).toBe("ok");
    expect(JSON.stringify(body.changed)).toContain("8 characters");
    expect(JSON.stringify(body.changed)).toContain("14 characters");
  });
});
