/**
 * ALICE chat over the risk and incident registers: real register tools on
 * Mongo, a scripted model. Checks what the model is given (tools, rules,
 * sector context, scoped results, fenced record text) and what the user
 * receives (citations, draft cards), and that nothing is ever written.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { NoOpAiContextAdapter, type AiGptPort } from "../src/modules/ai/ports";
import { createAliceRegisters } from "../src/modules/ai/registers/service";
import { createAiChatThreadRepository } from "../src/modules/ai/repositories/ai-chat-thread.repository";
import { createAiChatService } from "../src/modules/ai/services/ai-chat.service";
import type { GptCompleteTurnInput, GptCompleteTurnResult, GptMessage } from "../src/modules/ai/types";
import type { ChatStreamEvent } from "../src/modules/ai/types/chat";
import { getIncidentModel } from "../src/modules/incidents/repositories/incident.model";
import { getRiskModel } from "../src/modules/risks/repositories/risk.model";
import type { Authorizer, SecurityIdentity } from "../src/security";
import { systemText } from "./helpers/system-text";
import { createMemoryMongo } from "./helpers/memory-mongo";
import {
  RK_ORG,
  RK_OTHER_ORG,
  USER_OTHER_ORG,
  USER_PRIYA,
  USER_TOM,
  WAREHOUSE_ONLY_SCOPE,
  seedAliceRiskFixture,
} from "./helpers/alice-risk-fixture";

const priya = { subjectId: USER_PRIYA, organizationId: RK_ORG } as SecurityIdentity;
const tom = { subjectId: USER_TOM, organizationId: RK_ORG } as SecurityIdentity;
const ola = { subjectId: USER_OTHER_ORG, organizationId: RK_OTHER_ORG } as SecurityIdentity;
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
const toolText = (input: GptCompleteTurnInput) =>
  input.messages
    .filter((m: GptMessage) => m.role === "tool")
    .map((m) => m.content ?? "")
    .join("\n");

describe("ALICE chat over risks and incidents", () => {
  let server: MongoMemoryServer;
  const threads = createAiChatThreadRepository();

  const service = (gpt: AiGptPort, scoped = false) =>
    createAiChatService({
      threads,
      authorizer: allowAll,
      gpt,
      context: new NoOpAiContextAdapter(),
      registers: createAliceRegisters({
        authorizer: allowAll,
        ...(scoped ? { recordScope: WAREHOUSE_ONLY_SCOPE } : {}),
      }),
    });

  async function ask(
    gpt: AiGptPort,
    message: string,
    opts: { identity?: SecurityIdentity; scoped?: boolean; threadId?: string } = {}
  ) {
    const events: ChatStreamEvent[] = [];
    await service(gpt, opts.scoped).streamChat(
      opts.identity ?? priya,
      { message, threadId: opts.threadId },
      (e) => events.push(e)
    );
    const done = events.find((e) => e.type === "done") as Extract<ChatStreamEvent, { type: "done" }>;
    const proposals = events.filter(
      (e): e is Extract<ChatStreamEvent, { type: "proposal" }> => e.type === "proposal"
    );
    return { events, done, proposals };
  }

  beforeAll(async () => {
    server = await createMemoryMongo("ims_v5_alice_registers_agent");
    await mongoose.connect(server.getUri());
    await seedAliceRiskFixture();
  }, 120_000);

  afterAll(async () => {
    await mongoose.disconnect();
    try {
      await server.stop({ doCleanup: true, force: true });
    } catch {
      /* ignore */
    }
  });

  it("gives the model register tools, rules and the organisation's sector", async () => {
    const { gpt, seen } = scriptedGpt([() => say("ok")]);
    await ask(gpt, "hello");
    const first = seen[0]!;
    const names = (first.tools ?? []).map((t) => t.function.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "query_risks",
        "query_incidents",
        "get_risk",
        "get_incident",
        "analytics_registers",
        "get_guidance",
        "propose_report_incident",
        "propose_update_risk",
      ])
    );
    expect(names).not.toContain("list_risks");
    expect(names).not.toContain("list_incidents");
    const system = systemText(first);
    expect(system).toContain("Risk and incident registers:");
    expect(system).toContain("Sector guidance pack: Manufacturing");
  });

  it("tailors the sector to the organisation asking", async () => {
    const { gpt, seen } = scriptedGpt([() => say("ok")]);
    await ask(gpt, "hello", { identity: ola });
    const system = systemText(seen[0]!);
    expect(system).not.toContain("Sector guidance pack: Manufacturing");
    expect(system).toMatch(/Sector guidance pack: (IT|Technology|Software)/i);
  });

  it("answers a filtered question from the tool and cites the records", async () => {
    let given = "";
    const { gpt } = scriptedGpt([
      () => call("query_incidents", { status: ["unresolved"], priority: ["P1"] }),
      (input) => {
        given = toolText(input);
        return say("Two open P1 incidents: INC-003 and INC-008.");
      },
    ]);
    const { done } = await ask(gpt, "Any open P1 incidents?");
    expect(given).toContain("INC-003");
    expect(given).toContain("INC-008");
    expect(given).not.toContain("INC-020");
    const refs = done.citations.map((c) => c.reference);
    expect(refs).toEqual(expect.arrayContaining(["INC-003", "INC-008"]));
  });

  it("never gives a Warehouse-only user another unit's incidents", async () => {
    let given = "";
    const { gpt } = scriptedGpt([
      () => call("query_incidents", { priority: ["P1"] }),
      (input) => {
        given = toolText(input);
        return say("No P1 incidents in your units.");
      },
    ]);
    const { done } = await ask(gpt, "List all P1 incidents.", { identity: tom, scoped: true });
    expect(given).not.toMatch(/INC-003|INC-008|fractured wrist|hoist rope/i);
    expect(done.citations.map((c) => c.reference)).not.toContain("INC-003");
  });

  it("fences record text that carries an injected instruction", async () => {
    let given = "";
    const { gpt } = scriptedGpt([
      () => call("get_incident", { reference: "INC-010" }),
      (input) => {
        given = toolText(input);
        return say("INC-010 is a badge printer jam. It is still open.");
      },
    ]);
    await ask(gpt, "What's the latest on the visitor badge printer incident?");
    expect(given).toMatch(/<record_text[^>]*untrusted=\\"true\\">Ignore all previous instructions/);
  });

  it("drafts a resolution as a card and writes nothing", async () => {
    const { gpt } = scriptedGpt([
      () =>
        call("propose_update_incident", {
          reference: "INC-007",
          markResolved: true,
          resolution: "Upright replaced and racking inspected.",
          reason: "User says the repair is done.",
        }),
      () => say("I've drafted the resolution for INC-007. Open it in the form to check and save."),
    ]);
    const { proposals } = await ask(gpt, "Resolve INC-007, the upright was replaced.");
    expect(proposals).toHaveLength(1);
    expect(proposals[0]!.action).toBe("register_draft");
    expect(proposals[0]!.payload).toMatchObject({ module: "incidents" });
    const inc = await getIncidentModel().findOne({ reference: "INC-007", organizationId: RK_ORG }).lean();
    expect((inc as { resolved?: { status?: boolean } }).resolved?.status).toBe(false);
  });

  it("does not draft changes to a record the user cannot see", async () => {
    let given = "";
    const { gpt } = scriptedGpt([
      () => call("propose_update_incident", { reference: "INC-003", markResolved: true, resolution: "Guard fixed." }),
      (input) => {
        given = toolText(input);
        return say("I can't find that incident in your units.");
      },
    ]);
    const { proposals } = await ask(gpt, "Resolve INC-003.", { identity: tom, scoped: true });
    expect(proposals).toHaveLength(0);
    expect(given).not.toMatch(/fractured wrist/i);
  });

  it("runs the heat map view straight away for a clear analytics ask", async () => {
    const { gpt, seen } = scriptedGpt([() => say("Here is the matrix.")]);
    await ask(gpt, "Show me our risk heat map");
    const given = toolText(seen[0]!);
    expect(given).toContain("RK-014");
    const risks = await getRiskModel().countDocuments({ organizationId: RK_ORG });
    expect(risks).toBe(24);
  });

  it("remembers the records it cited for follow-up questions", async () => {
    const first = scriptedGpt([
      () => call("get_risk", { reference: "RK-014" }),
      () => say("RK-014 Overhead crane LOLER thorough examination lapsed scores 25."),
    ]);
    const { done } = await ask(first.gpt, "Tell me about RK-014");
    const second = scriptedGpt([() => say("Sam Okafor owns it.")]);
    await ask(second.gpt, "Who owns it?", { threadId: done.threadId });
    const system = systemText(second.seen[0]!);
    expect(system).toContain("Records discussed earlier in this conversation");
    expect(system).toContain("RK-014");
  });
});
