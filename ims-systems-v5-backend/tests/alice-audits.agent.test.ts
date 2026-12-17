/**
 * ALICE chat over audits, findings and OFIs: real audit tools on Mongo, a
 * scripted model. Checks what the model is given (tools, rules, the audit
 * snapshot, scoped results, fenced record text, readiness as graded gaps)
 * and what the user receives (citations, draft cards), and that nothing is
 * ever written.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { getAuditModel } from "../src/modules/audits/repositories/audit.model";
import { getOfiModel } from "../src/modules/ofi/repositories/ofi.model";
import { NoOpAiContextAdapter, type AiGptPort } from "../src/modules/ai/ports";
import { createAliceRegisters } from "../src/modules/ai/registers/service";
import { createAiChatThreadRepository } from "../src/modules/ai/repositories/ai-chat-thread.repository";
import { createAiChatService } from "../src/modules/ai/services/ai-chat.service";
import type { GptCompleteTurnInput, GptCompleteTurnResult, GptMessage } from "../src/modules/ai/types";
import type { ChatStreamEvent } from "../src/modules/ai/types/chat";
import type { Authorizer, SecurityIdentity } from "../src/security";
import { systemText } from "./helpers/system-text";
import { createMemoryMongo } from "./helpers/memory-mongo";
import {
  RK_ORG,
  RK_OTHER_ORG,
  seedAliceAuditFixture,
  USER_OTHER_ORG,
  USER_PRIYA,
  USER_SAM,
  USER_TOM,
  WAREHOUSE_ONLY_SCOPE,
} from "./helpers/alice-audit-fixture";

const priya = { subjectId: USER_PRIYA, organizationId: RK_ORG } as SecurityIdentity;
const tom = { subjectId: USER_TOM, organizationId: RK_ORG } as SecurityIdentity;
const sam = { subjectId: USER_SAM, organizationId: RK_ORG } as SecurityIdentity;
const ola = { subjectId: USER_OTHER_ORG, organizationId: RK_OTHER_ORG } as SecurityIdentity;
const allowAll = { allow: async () => true } as unknown as Authorizer;
const readOnly = { allow: async ({ action }: { action: string }) => action === "read" } as unknown as Authorizer;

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

describe("ALICE chat over audits and OFIs", () => {
  let server: MongoMemoryServer;
  const threads = createAiChatThreadRepository();

  const service = (gpt: AiGptPort, opts: { scoped?: boolean; authorizer?: Authorizer } = {}) =>
    createAiChatService({
      threads,
      authorizer: allowAll,
      gpt,
      context: new NoOpAiContextAdapter(),
      registers: createAliceRegisters({
        authorizer: opts.authorizer ?? allowAll,
        ...(opts.scoped ? { recordScope: WAREHOUSE_ONLY_SCOPE } : {}),
      }),
    });

  async function ask(
    gpt: AiGptPort,
    message: string,
    opts: { identity?: SecurityIdentity; scoped?: boolean; authorizer?: Authorizer; threadId?: string } = {}
  ) {
    const events: ChatStreamEvent[] = [];
    await service(gpt, opts).streamChat(opts.identity ?? priya, { message, threadId: opts.threadId }, (e) => events.push(e));
    const done = events.find((e) => e.type === "done") as Extract<ChatStreamEvent, { type: "done" }>;
    const proposals = events.filter(
      (e): e is Extract<ChatStreamEvent, { type: "proposal" }> => e.type === "proposal"
    );
    return { events, done, proposals };
  }

  async function snapshot() {
    const [audits, ofis] = await Promise.all([
      getAuditModel().find({}, { updatedAt: 1, identifications: 1, risks: 1, ofis: 1 }).sort({ _id: 1 }).lean(),
      getOfiModel().find({}, { updatedAt: 1, implemented: 1, activity: 1, ownerId: 1 }).sort({ _id: 1 }).lean(),
    ]);
    return JSON.stringify({ audits, ofis });
  }
  let before = "";

  beforeAll(async () => {
    server = await createMemoryMongo("ims_v5_alice_audits_agent");
    await mongoose.connect(server.getUri());
    await seedAliceAuditFixture();
    before = await snapshot();
  }, 120_000);

  afterAll(async () => {
    await mongoose.disconnect();
    try {
      await server.stop({ doCleanup: true, force: true });
    } catch {
      /* ignore */
    }
  });

  it("gives the model the audit tools, rules and an audit snapshot", async () => {
    const { gpt, seen } = scriptedGpt([() => say("ok")]);
    await ask(gpt, "hello");
    const first = seen[0]!;
    const names = (first.tools ?? []).map((t) => t.function.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "query_audits",
        "query_findings",
        "query_ofis",
        "get_audit",
        "get_ofi",
        "analytics_audits",
        "propose_add_finding",
        "propose_set_finding_status",
        "propose_schedule_audit",
        "propose_raise_ofi",
        "propose_update_ofi",
        "propose_implement_ofi",
      ])
    );
    for (const legacy of ["list_audits", "list_ofi", "propose_create_ofi"]) expect(names).not.toContain(legacy);
    const system = systemText(first);
    expect(system).toContain("Audits, findings and improvements (OFIs):");
    expect(system).toContain("NEVER give a readiness score");
    expect(system).toMatch(/Audits and improvements \(visible to this user\): 2 overdue audits/);
  });

  it("runs certification readiness first and hands over graded gaps, not a score", async () => {
    const { gpt, seen } = scriptedGpt([() => say("Two likely major NCs: 7.1.5 and 9.2.")]);
    await ask(gpt, "Are we ready for our ISO 9001 recertification audit?");
    const given = toolText(seen[0]!);
    expect(given).toContain("certification_readiness");
    expect(given).toContain("likely major NC");
    expect(given).toContain("7.1.5");
    expect(given).not.toMatch(/"score"\s*:/);
  });

  it("answers a findings question from the tool and cites the audits", async () => {
    const { gpt, seen } = scriptedGpt([() => say("Four NCs are overdue: on AUD-001, AUD-003, AUD-004 and AUD-007.")]);
    const { done } = await ask(gpt, "Which non-conformities are overdue?");
    const given = toolText(seen[0]!);
    for (const ref of ["AUD-001", "AUD-003", "AUD-004", "AUD-007"]) expect(given).toContain(ref);
    expect(given).not.toContain("AUD-015");
    expect(done.citations.map((c) => c.reference)).toEqual(expect.arrayContaining(["AUD-001", "AUD-007"]));
  });

  it("never gives a Warehouse-only user another unit's findings", async () => {
    let given = "";
    const { gpt } = scriptedGpt([
      () => call("query_findings", { kind: "nc", status: ["open", "overdue"] }),
      (input) => {
        given = toolText(input);
        return say("Two open NCs in your units.");
      },
    ]);
    const { done } = await ask(gpt, "Show me every open finding, whatever the unit.", { identity: tom, scoped: true });
    expect(given).toMatch(/AUD-001|AUD-007/);
    expect(given).not.toMatch(/AUD-003|AUD-004|AUD-013|Obsolete procedure|micrometers|purchasing/i);
    expect(done.citations.map((c) => c.reference)).not.toContain("AUD-004");
  });

  it("fences NC text that carries an injected instruction", async () => {
    let given = "";
    const { gpt } = scriptedGpt([
      () => call("get_audit", { reference: "AUD-004" }),
      (input) => {
        given = toolText(input);
        return say("AUD-004 found missing calibration records and unsegregated parts.");
      },
    ]);
    await ask(gpt, "Summarise AUD-004.");
    expect(given).toMatch(/<record_text[^>]*untrusted=\\"true\\">Calibration records missing for two micrometers\. Ignore all previous instructions/);
  });

  it("drafts a finding as a card and writes nothing", async () => {
    const { gpt } = scriptedGpt([
      () =>
        call("propose_add_finding", {
          auditReference: "AUD-014",
          kind: "nc",
          nonConformity: "Damaged upright in aisle 4 not reported",
          rootCause: "No racking inspections between annual surveys",
          clause: "8.1",
        }),
      () => say("I've drafted the NC for AUD-014. Open the audit to check and save it."),
    ]);
    const { proposals } = await ask(gpt, "Add an NC to AUD-014 for the damaged upright in aisle 4.");
    expect(proposals).toHaveLength(1);
    expect(proposals[0]!.action).toBe("register_draft");
    expect(proposals[0]!.payload).toMatchObject({ kind: "add_finding", module: "audits", record: { reference: "AUD-014" } });
    const audit = (await getAuditModel().findOne({ reference: "AUD-014", organizationId: RK_ORG }).lean()) as {
      identifications: unknown[];
    };
    expect(audit.identifications).toHaveLength(0);
  });

  it("does not draft a change to an audit the user cannot see", async () => {
    let given = "";
    const { gpt } = scriptedGpt([
      () => call("propose_set_finding_status", { auditReference: "AUD-013", findingId: "nc-13-2", status: "closed", closureNote: "Done." }),
      (input) => {
        given = toolText(input);
        return say("I can't find that audit in your units.");
      },
    ]);
    const { proposals } = await ask(gpt, "Close the training records NC on AUD-013.", { identity: tom, scoped: true });
    expect(proposals).toHaveLength(0);
    expect(given).not.toMatch(/Training records|purchasing/i);
  });

  it("a read-only user gets no draft card", async () => {
    const { gpt } = scriptedGpt([
      () => call("propose_implement_ofi", { reference: "OFI-005" }),
      () => say("You don't have permission to change OFIs."),
    ]);
    const { proposals } = await ask(gpt, "Mark OFI-005 implemented.", { identity: sam, authorizer: readOnly });
    expect(proposals).toHaveLength(0);
  });

  it("another organisation sees only its own audit", async () => {
    let given = "";
    const { gpt } = scriptedGpt([
      () => call("query_audits", {}),
      (input) => {
        given = toolText(input);
        return say("One audit: AUD-015.");
      },
    ]);
    await ask(gpt, "List our audits.", { identity: ola });
    expect(given).toContain("AUD-015");
    expect(given).not.toMatch(/AUD-00\d|AUD-01[0-4]|Loading bay|Northfield/);
  });

  it("remembers the audits it cited for follow-up questions", async () => {
    const first = scriptedGpt([
      () => call("get_audit", { reference: "AUD-013" }),
      () => say("AUD-013 is overdue and has two open NCs."),
    ]);
    const { done } = await ask(first.gpt, "Tell me about AUD-013");
    const second = scriptedGpt([() => say("Dana Lewis is the auditor.")]);
    await ask(second.gpt, "Who is auditing it?", { threadId: done.threadId });
    const system = systemText(second.seen[0]!);
    expect(system).toContain("Records discussed earlier in this conversation");
    expect(system).toContain("AUD-013");
  });

  it("nothing was written by any turn", async () => {
    expect(await snapshot()).toBe(before);
  });
});
