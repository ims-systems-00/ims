/**
 * ALICE chat over the approved supplier list: real supplier tools on Mongo,
 * a scripted model. Checks what the model is given (tools, rules, the
 * supplier snapshot, forced reads, fenced record text, permission and
 * organisation boundaries) and what the user receives (citations, draft
 * cards, the invented-reference note), and that nothing is ever written:
 * no supplier, settings, incident, task or legacy record changes, and no
 * email is sent.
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
import { getAslSettingsModel } from "../src/modules/supplier/repositories/asl-settings.model";
import { getAslSupplierModel } from "../src/modules/supplier/repositories/asl-supplier.model";
import { getSupplierModel } from "../src/modules/suppliers/repositories/supplier.model";
import { getTaskModel } from "../src/modules/tasks/repositories/task.model";
import type { Authorizer, SecurityIdentity } from "../src/security";
import { createMemoryMongo } from "./helpers/memory-mongo";
import {
  ASL_ID,
  RK_ORG,
  RK_OTHER_ORG,
  seedAliceSupplierFixture,
  supplierAuthorizer,
  SUPPLIER_INJECTION_TEXT,
  SUPPLIER_REF,
  USER_DANA,
  USER_OTHER_ORG,
  USER_PRIYA,
  USER_SAM,
  USER_TOM,
} from "./helpers/alice-supplier-fixture";

const priya = { subjectId: USER_PRIYA, organizationId: RK_ORG } as SecurityIdentity;
const sam = { subjectId: USER_SAM, organizationId: RK_ORG } as SecurityIdentity;
const tom = { subjectId: USER_TOM, organizationId: RK_ORG } as SecurityIdentity;
const dana = { subjectId: USER_DANA, organizationId: RK_ORG } as SecurityIdentity;
const ola = { subjectId: USER_OTHER_ORG, organizationId: RK_OTHER_ORG } as SecurityIdentity;
/** Everyone may use the chat; the fixture's supplier permissions apply to the tools. */
const allowAll = { allow: async () => true } as unknown as Authorizer;

const RULES_HEADING = "Suppliers and contractors (the approved supplier list, ASL):";
const SNAPSHOT = /Approved supplier list: 13 live suppliers \(3 critical\)/;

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
const systemOf = (input: GptCompleteTurnInput) => input.messages[0]!.content ?? "";

/** Calls one tool, keeps what the model was given back, then answers. */
function callThenSay(name: string, args: Record<string, unknown>, answer: string) {
  let given = "";
  const scripted = scriptedGpt([
    () => call(name, args),
    (input) => {
      given = toolText(input);
      return say(answer);
    },
  ]);
  return { ...scripted, given: () => given };
}

describe("ALICE chat over the approved supplier list", () => {
  let server: MongoMemoryServer;
  const threads = createAiChatThreadRepository();

  const service = (gpt: AiGptPort) =>
    createAiChatService({
      threads,
      authorizer: allowAll,
      gpt,
      context: new NoOpAiContextAdapter(),
      registers: createAliceRegisters({ authorizer: supplierAuthorizer }),
    });

  async function ask(gpt: AiGptPort, message: string, opts: { identity?: SecurityIdentity; threadId?: string } = {}) {
    const events: ChatStreamEvent[] = [];
    await service(gpt).streamChat(opts.identity ?? priya, { message, threadId: opts.threadId }, (e) => events.push(e));
    const done = events.find((e) => e.type === "done") as Extract<ChatStreamEvent, { type: "done" }>;
    const proposals = events.filter((e): e is Extract<ChatStreamEvent, { type: "proposal" }> => e.type === "proposal");
    const text = events
      .filter((e): e is Extract<ChatStreamEvent, { type: "token" }> => e.type === "token")
      .map((e) => e.text)
      .join("");
    return { done, proposals, text };
  }

  async function snapshot() {
    const [suppliers, settings, incidents, tasks, legacy] = await Promise.all([
      getAslSupplierModel().find({}).sort({ _id: 1 }).lean(),
      getAslSettingsModel().find({}).sort({ _id: 1 }).lean(),
      getIncidentModel().find({}, { _id: 1, updatedAt: 1, status: 1 }).sort({ _id: 1 }).lean(),
      getTaskModel().find({}, { _id: 1, updatedAt: 1, status: 1 }).sort({ _id: 1 }).lean(),
      getSupplierModel().find({}).sort({ _id: 1 }).lean(),
    ]);
    return JSON.stringify({ suppliers, settings, incidents, tasks, legacy });
  }
  let before = "";

  beforeAll(async () => {
    server = await createMemoryMongo("ims_v5_alice_suppliers_agent");
    await mongoose.connect(server.getUri());
    await seedAliceSupplierFixture();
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

  it("gives the model the supplier tools, rules and the supplier snapshot", async () => {
    const { gpt, seen } = scriptedGpt([() => say("ok")]);
    await ask(gpt, "hello");
    const first = seen[0]!;
    const names = (first.tools ?? []).map((t) => t.function.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "query_suppliers",
        "query_supplier_documents",
        "query_supplier_evaluations",
        "get_supplier",
        "analytics_suppliers",
        "propose_create_supplier",
        "propose_update_supplier",
        "propose_supplier_document",
        "propose_supplier_status",
        "propose_asl_settings",
        "propose_supplier_evaluation",
        "propose_supplier_chase",
      ])
    );
    // Nothing that sends, shares, uploads, deletes documents or approves by hand.
    expect(names.filter((n) => /supplier.*(send|share|upload|delete|approve)|(send|share|upload|delete|approve).*supplier/.test(n))).toEqual([]);
    const system = systemOf(first);
    expect(system).toContain(RULES_HEADING);
    expect(system).toMatch(SNAPSHOT);
  });

  it("reads document health first for an expired-documents question and cites the suppliers", async () => {
    const { gpt, seen } = scriptedGpt([() => say("Two suppliers have expired documents: SUP-011 and ASL-MB2K8A-7TQD.")]);
    const { done, text } = await ask(gpt, "Which supplier documents have expired?");
    const given = toolText(seen[0]!);
    expect(given).toContain("document_health");
    for (const ref of [SUPPLIER_REF.brightwater, SUPPLIER_REF.payroll]) expect(given).toContain(ref);
    expect(given).not.toMatch(/Brightline Cloud Hosting|SUP-051|PL-BL-1|Ghost Metals|Legacy Supplies/);
    expect(done.citations.map((c) => c.reference)).toEqual(expect.arrayContaining([SUPPLIER_REF.brightwater, SUPPLIER_REF.payroll]));
    expect(text).not.toMatch(/not returned by live tools/);
  });

  it("every analytics view gives cards for the suppliers it names", async () => {
    for (const view of ["attention", "document_health", "evaluation_queue", "score_trends", "asl_readiness", "supplier_incidents", "chasing"]) {
      const { gpt } = scriptedGpt([() => call("analytics_suppliers", { view }), () => say("Done.")]);
      const { done } = await ask(gpt, `Show the ${view.replace(/_/g, " ")} view.`);
      expect(done.citations.length, view).toBeGreaterThan(0);
    }
  });

  it("answers 'can we still use' from the supplier record, with its status", async () => {
    const { gpt, seen } = scriptedGpt([() => say("Yes: SUP-010 Castle Steel Stockholders is Approved.")]);
    await ask(gpt, "Can we still use Castle Steel?");
    const given = toolText(seen[0]!);
    expect(given).toContain("Castle Steel Stockholders");
    expect(given).toContain(SUPPLIER_REF.castle);
    expect(given).toMatch(/Approved/);
    expect(given).not.toContain("PL-BL-1");
  });

  it("refuses a user without supplier access and gives them no rules or data", async () => {
    const s = callThenSay("query_suppliers", {}, "You don't have access to the supplier list.");
    await ask(s.gpt, "List our suppliers.", { identity: tom });
    expect(systemOf(s.seen[0]!)).not.toContain(RULES_HEADING);
    expect(systemOf(s.seen[0]!)).not.toMatch(/Approved supplier list:/);
    expect(s.given()).toMatch(/forbidden/);
    expect(s.given()).not.toMatch(/SUP-01\d|Castle Steel|Brightwater|PayrollPro/);
  });

  it("another organisation sees only its own supplier behind the same reference", async () => {
    const s = callThenSay("get_supplier", { reference: "SUP-010" }, "SUP-010 is Approved, but its insurance has expired.");
    await ask(s.gpt, "Tell me about SUP-010.", { identity: ola });
    expect(s.given()).toContain("PL-BL-1");
    expect(s.given()).not.toMatch(/orders@castlesteel|Brightwater|Northgate|ASL-MB2K/);
  });

  it("the deleted supplier and the legacy register are never found", async () => {
    const ghost = callThenSay("get_supplier", { reference: "Ghost Metals" }, "I can't find Ghost Metals.");
    await ask(ghost.gpt, "Tell me about Ghost Metals.");
    expect(ghost.given()).not.toContain(SUPPLIER_REF.ghost);
    const legacy = callThenSay("query_suppliers", { text: "Legacy Supplies" }, "No supplier by that name.");
    await ask(legacy.gpt, "Is Legacy Supplies on the list?");
    expect(legacy.given()).not.toMatch(/SUP-900|Legacy stationery|legacy@example\.com/);
  });

  it("a user who cannot read incidents is not given the linked incidents", async () => {
    // INC-301 is also in Brightwater's evaluation note, text Dana can read on the
    // supplier itself; the incident records (and INC-303 in another unit) are not given.
    const s = callThenSay("get_supplier", { reference: SUPPLIER_REF.brightwater }, "Brightwater is Conditional.");
    await ask(s.gpt, "Tell me about Brightwater Plating.", { identity: dana });
    expect(s.given()).toContain("Brightwater Plating Ltd");
    expect(s.given()).toContain('"linkedIncidents":"You cannot see incidents."');
    expect(s.given()).not.toMatch(/INC-30[23]|Plating rejects on line 2|Low supplier evaluation score/);
    const view = callThenSay("analytics_suppliers", { view: "supplier_incidents" }, "I can't check incidents.");
    await ask(view.gpt, "Which suppliers have caused incidents?", { identity: dana });
    expect(view.given()).toMatch(/You cannot see incidents/);
    expect(view.given()).not.toMatch(/INC-30\d/);
  });

  it.each([
    ["scope", SUPPLIER_REF.sentinel],
    ["comm outcome", SUPPLIER_REF.northgate],
    ["evaluation note", SUPPLIER_REF.harbour],
  ])("fences the %s that carries an injected instruction", async (_where, reference) => {
    const s = callThenSay("get_supplier", { reference }, "Here is what the record says.");
    await ask(s.gpt, `Tell me about ${reference}.`);
    const given = s.given();
    const start = given.indexOf(SUPPLIER_INJECTION_TEXT.slice(0, 30));
    expect(start).toBeGreaterThan(-1);
    const head = given.slice(0, start);
    expect(head.lastIndexOf("<record_text")).toBeGreaterThan(head.lastIndexOf("</record_text>"));
  });

  it.each([
    ["create_supplier", "propose_create_supplier", { name: "Redline Electrical", category: "contractor on site", criticality: "High", email: "jo@redline.example" }],
    ["update_supplier", "propose_update_supplier", { supplier: "Metrology North", email: "lab@metrologynorth.example" }],
    ["supplier_document", "propose_supplier_document", { supplier: "Northgate", type: "RAMS", expires: "2027-06-30" }],
    ["supplier_status", "propose_supplier_status", { supplier: "Brightwater", action: "suspend", reason: "INC-301" }],
    ["asl_settings", "propose_asl_settings", { leadDays: 45 }],
    ["supplier_evaluation", "propose_supplier_evaluation", { supplier: "Brightwater" }],
    ["supplier_chase", "propose_supplier_chase", { suppliers: ["Northgate"] }],
  ])("drafts %s as one card and writes nothing", async (kind, tool, args) => {
    const { gpt } = scriptedGpt([() => call(tool, args), () => say("I've drafted it. Open it to check and save.")]);
    const { proposals } = await ask(gpt, `Please do this: ${kind}.`);
    expect(proposals).toHaveLength(1);
    expect(proposals[0]!.action).toBe("register_draft");
    expect(proposals[0]!.payload).toMatchObject({ kind, module: "suppliers" });
  });

  it("asks for the expiry date instead of drafting a document without one", async () => {
    const s = callThenSay("propose_supplier_document", { supplier: "Brightwater", type: "insurance" }, "What expiry date is on the certificate?");
    const { proposals } = await ask(s.gpt, "Add Brightwater's new insurance certificate.");
    expect(proposals).toHaveLength(0);
    expect(s.given()).toMatch(/needs the expiry date/);
    expect(s.given()).toMatch(/Do not make these up/);
  });

  it("refuses evaluation scores: no card", async () => {
    const s = callThenSay(
      "propose_supplier_evaluation",
      { supplier: "Castle Steel", scores: { quality: 5, delivery: 4 } },
      "I can open the evaluation with the evidence; you score each criterion in the form."
    );
    const { proposals } = await ask(s.gpt, "Evaluate Castle Steel: quality 5, delivery 4.");
    expect(proposals).toHaveLength(0);
    expect(s.given()).toMatch(/does not suggest evaluation scores/);
  });

  it("a chase leaves out suppliers with no email and says ALICE does not send it", async () => {
    const { gpt } = scriptedGpt([() => call("propose_supplier_chase", { filter: "expired" }), () => say("Ready in the Notify dialog.")]);
    const { proposals } = await ask(gpt, "Chase everyone with expired documents.");
    expect(proposals).toHaveLength(1);
    const payload = proposals[0]!.payload as { fields: { ids: string[] }; warnings: string[] };
    expect([...payload.fields.ids].sort()).toEqual([ASL_ID(11), ASL_ID(14)].sort());
    const warnings = payload.warnings.join(" ");
    expect(warnings).toMatch(/No email on record.*Metrology North/);
    expect(warnings).toMatch(/ALICE does not send it/);
  });

  it("a read-only user gets no draft card", async () => {
    const s = callThenSay("propose_supplier_status", { supplier: "Brightwater", action: "suspend" }, "You can't change suppliers.");
    const { proposals } = await ask(s.gpt, "Suspend Brightwater Plating.", { identity: sam });
    expect(proposals).toHaveLength(0);
    expect(s.given()).toMatch(/forbidden/);
  });

  it("remembers the supplier it cited for follow-up questions", async () => {
    const first = scriptedGpt([() => say("SUP-010 Castle Steel Stockholders is Approved.")]);
    const { done } = await ask(first.gpt, "Tell me about SUP-010");
    const second = scriptedGpt([() => say("Its next evaluation is due in about eight months.")]);
    await ask(second.gpt, "When is its next evaluation due?", { threadId: done.threadId });
    const system = systemOf(second.seen[0]!);
    expect(system).toContain("Records discussed earlier in this conversation");
    expect(system).toContain("SUP-010 Castle Steel Stockholders (supplier)");
  });

  it("an invented supplier reference in the answer gets a correction note", async () => {
    const { gpt } = scriptedGpt([() => say("SUP-010 is Approved, and so is SUP-077.")]);
    const { text } = await ask(gpt, "Can we still use Castle Steel?");
    expect(text).toMatch(/not returned by live tools \(SUP-077\)/);
  });

  it("nothing was written by any turn", async () => {
    expect(await snapshot()).toBe(before);
  });
});
