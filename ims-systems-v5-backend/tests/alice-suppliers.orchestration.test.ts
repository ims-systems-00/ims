/**
 * ALICE × Suppliers orchestration: clear supplier-list asks run the right
 * supplier tool first; a SUP-/ASL- reference is read only when it is one of
 * this organisation's suppliers and the user can read the list; supplier
 * words route to the suppliers module; the rules and the snapshot are given
 * only to readers; the open supplier on the hub is passed to get_supplier;
 * invented supplier references are caught; supplier text stays fenced.
 * Facts come from helpers/alice-supplier-fixture.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { verifyAliceCitations } from "../src/modules/ai/lib/citation-verifier";
import { assetTagIn, emptyRetryTool, resolveRegisterForcedTool, supplierRefIn } from "../src/modules/ai/lib/forced-tools";
import { routeChatIntent } from "../src/modules/ai/lib/intent-router";
import { buildOrgContextBlock } from "../src/modules/ai/lib/org-context";
import { NoOpAiContextAdapter, type AiGptPort } from "../src/modules/ai/ports";
import { createAliceRegisters } from "../src/modules/ai/registers/service";
import { createAiChatThreadRepository } from "../src/modules/ai/repositories/ai-chat-thread.repository";
import {
  ALICE_CHAT_PROMPT_VERSION,
  createAiChatService,
  recentRegisterRecordsBlock,
  SUPPLIER_RULES,
} from "../src/modules/ai/services/ai-chat.service";
import type { GptCompleteTurnInput, GptCompleteTurnResult, GptMessage } from "../src/modules/ai/types";
import type { AiContextCard, ChatStreamEvent, StreamChatInput } from "../src/modules/ai/types/chat";
import type { SecurityIdentity } from "../src/security";
import { createMemoryMongo } from "./helpers/memory-mongo";
import {
  ASL_ID,
  RK_ORG,
  seedAliceSupplierFixture,
  supplierAuthorizer,
  SUPPLIER_INJECTION_TEXT,
  SUPPLIER_REF,
  USER_PRIYA,
  USER_TOM,
} from "./helpers/alice-supplier-fixture";

const priya = { subjectId: USER_PRIYA, organizationId: RK_ORG } as SecurityIdentity;
const tom = { subjectId: USER_TOM, organizationId: RK_ORG } as SecurityIdentity;

const forced = (q: string) => {
  const f = resolveRegisterForcedTool(q);
  return f ? { name: f.name, ...(f.args as Record<string, unknown>) } : null;
};

describe("forced supplier tools for clear asks", () => {
  it.each([
    ["Tell me about SUP-010", { name: "get_supplier", reference: "SUP-010" }],
    ["what about asl-mb2k8a-7tqd?", { name: "get_supplier", reference: "ASL-MB2K8A-7TQD" }],
    ["Which supplier documents have expired?", { name: "analytics_suppliers", view: "document_health" }],
    ["Is any contractor insurance out of date?", { name: "analytics_suppliers", view: "document_health" }],
    ["Which suppliers have missing certificates?", { name: "analytics_suppliers", view: "document_health" }],
    ["Which suppliers are due for re-evaluation?", { name: "analytics_suppliers", view: "evaluation_queue" }],
    ["Which supplier evaluations are overdue?", { name: "analytics_suppliers", view: "evaluation_queue" }],
    ["Is our approved supplier list ready for the audit?", { name: "analytics_suppliers", view: "asl_readiness" }],
    ["Are our suppliers ok for 8.4?", { name: "analytics_suppliers", view: "asl_readiness" }],
    ["Which suppliers have we chased and not heard back from?", { name: "analytics_suppliers", view: "chasing" }],
    ["Which suppliers haven't replied?", { name: "analytics_suppliers", view: "chasing" }],
    ["How are supplier scores trending?", { name: "analytics_suppliers", view: "score_trends" }],
    ["Which suppliers have caused incidents?", { name: "analytics_suppliers", view: "supplier_incidents" }],
    ["Which suppliers are suspended?", { name: "query_suppliers", status: ["Suspended"] }],
    ["Show removed suppliers", { name: "query_suppliers", status: ["Removed"], includeRemoved: true }],
    ["Which suppliers need attention?", { name: "analytics_suppliers", view: "attention" }],
  ])("%s", (q, expected) => {
    expect(forced(q)).toMatchObject(expected);
  });

  it("supplier references are never asset tags, and other references are not supplier references", () => {
    expect(assetTagIn("Is SUP-010 approved?")).toBeNull();
    expect(assetTagIn("ASL-MB2K8A-7TQD")).toBeNull();
    expect(supplierRefIn("Summarise RK-014 and LE-0201")).toBeNull();
    expect(forced("Tell me about LE-0201")).toMatchObject({ name: "get_asset" });
  });

  it("leaves incident, risk, document, equipment and people asks alone", () => {
    const notSupplier = (q: string) => expect(String(forced(q)?.name ?? "none")).not.toMatch(/supplier/);
    notSupplier("A contractor slipped in the yard");
    notSupplier("A contractor was hit by a forklift, any problems?");
    notSupplier("What are the supplier risk scores?");
    expect(forced("Which documents have expired?")).toBeNull();
    expect(forced("What's overdue for calibration?")).toMatchObject({ name: "analytics_inventory", view: "inspection_plan" });
    expect(forced("Who are our biggest stockholders?")).toBeNull();
    expect(forced("Summarise RK-014")).toBeNull();
  });

  it("an empty supplier answer is final: no fallback to the risk list", () => {
    const f = resolveRegisterForcedTool("Which supplier documents have expired?");
    expect(emptyRetryTool(f, routeChatIntent({ message: "supplier risks" }))).toBeNull();
  });
});

describe("supplier words route to the suppliers module", () => {
  it.each([
    ["Which supplier documents have expired?", "suppliers"],
    ["Is the calibration supplier approved?", "suppliers"],
    ["Has the scaffolding contractor sent their RAMS?", "suppliers"],
    ["Is the ASL up to date?", "suppliers"],
    ["Any incidents with suppliers?", "incidents"],
    ["What are our supplier risks?", "risks"],
    ["Which documents expired?", "documents"],
    ["What does our contractor management procedure say?", "documents"],
    ["Is the calibration up to date?", "inventory"],
  ])("%s → %s", (q, module) => {
    expect(routeChatIntent({ message: q }).primaryModule).toBe(module);
  });

  it("the supplier hub is a module hint", () => {
    expect(routeChatIntent({ message: "what needs doing?", pageHint: "suppliers" }).primaryModule).toBe("suppliers");
  });
});

describe("rules, follow-ups and citations", () => {
  it("states the status words, no scores, no sending and the draft rules", () => {
    for (const w of ["Conditional (approved before", "Prospective (not approved yet", "statusByRule", "no_expiry_date"]) {
      expect(SUPPLIER_RULES).toContain(w);
    }
    expect(SUPPLIER_RULES).toMatch(/Never compute an average, percentage, rating or score of your own, and never suggest evaluation scores/);
    expect(SUPPLIER_RULES).toMatch(/never a readiness score or percentage/);
    expect(SUPPLIER_RULES).toMatch(/never send emails or chase anyone/);
    expect(SUPPLIER_RULES).toMatch(/Never approve a supplier by hand/);
    expect(SUPPLIER_RULES).toMatch(/Never invent an expiry date, certificate reference, approver or score/);
    expect(SUPPLIER_RULES).toContain("<record_text>");
    for (const t of [
      "propose_create_supplier",
      "propose_update_supplier",
      "propose_supplier_document",
      "propose_supplier_status",
      "propose_asl_settings",
      "propose_supplier_evaluation",
      "propose_supplier_chase",
    ]) {
      expect(SUPPLIER_RULES).toContain(t);
    }
    // Later modules bump the version; the latest test pins it.
    expect(ALICE_CHAT_PROMPT_VERSION).toMatch(/^alice-chat-\d{4}-\d{2}-\d{2}-/);
  });

  it("remembers suppliers cited earlier", () => {
    const block = recentRegisterRecordsBlock([
      { role: "assistant", citations: [{ module: "suppliers", id: "s1", reference: "SUP-011", title: "Brightwater Plating Ltd", href: "/suppliers?supplier=s1" }] },
    ] as never);
    expect(block).toContain("SUP-011 Brightwater Plating Ltd (supplier)");
    expect(block).toContain("suppliers with get_supplier");
  });

  const card = (reference: string): AiContextCard =>
    ({ module: "suppliers", id: `id-${reference}`, reference, title: reference, href: "/suppliers" }) as AiContextCard;

  it("an invented supplier reference is flagged; the tools' and the user's own are not", () => {
    const answer = "SUP-010 is Approved. SUP-099 is Conditional. ASL-MB2K8A-7TQD is Conditional; ASL-ZZZZ99-0000 is fine.";
    const r = verifyAliceCitations(answer, [card("SUP-010"), card("ASL-MB2K8A-7TQD")]);
    expect(r.invented.sort()).toEqual(["ASL-ZZZZ99-0000", "SUP-099"]);
    const typed = verifyAliceCitations("SUP-099 is not on your supplier list.", [], { alsoAllowed: "is sup-099 approved?" });
    expect(typed.ok).toBe(true);
  });
});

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
const say = (content: string): GptCompleteTurnResult => ({ content, toolCalls: [], finishReason: "stop" });
const systemOf = (input: GptCompleteTurnInput) => input.messages.find((m: GptMessage) => m.role === "system")?.content ?? "";
const forcedCalls = (input: GptCompleteTurnInput) =>
  input.messages.flatMap((m: GptMessage) => (m.role === "assistant" && m.tool_calls ? m.tool_calls.map((c) => c.function) : []));
const toolText = (input: GptCompleteTurnInput) =>
  input.messages.filter((m: GptMessage) => m.role === "tool").map((m) => m.content ?? "").join("\n");

describe("with the fixture", () => {
  let server: MongoMemoryServer;
  const threads = createAiChatThreadRepository();
  const registers = () => createAliceRegisters({ authorizer: supplierAuthorizer });

  async function ask(identity: SecurityIdentity, message: string, answer = "ok", extra: Partial<StreamChatInput> = {}) {
    const { gpt, seen } = scriptedGpt([() => say(answer)]);
    const events: ChatStreamEvent[] = [];
    await createAiChatService({
      threads,
      authorizer: supplierAuthorizer,
      gpt,
      context: new NoOpAiContextAdapter(),
      registers: registers(),
    }).streamChat(identity, { message, ...extra }, (e) => events.push(e));
    const text = events
      .filter((e): e is Extract<ChatStreamEvent, { type: "token" }> => e.type === "token")
      .map((e) => e.text)
      .join("");
    return { first: seen[0]!, text };
  }

  beforeAll(async () => {
    server = await createMemoryMongo("ims_v5_alice_suppliers_orchestration");
    await mongoose.connect(server.getUri());
    await seedAliceSupplierFixture();
  }, 120_000);

  afterAll(async () => {
    await mongoose.disconnect();
    try {
      await server.stop({ doCleanup: true, force: true });
    } catch {
      /* ignore */
    }
  });

  it("the organisation block carries the supplier snapshot, the hub's totals", async () => {
    const block = await buildOrgContextBlock({ organizationId: RK_ORG, identity: priya, knowledge: null, registers: registers() });
    expect(block).toMatch(
      /Approved supplier list: 13 live suppliers \(3 critical\); 8 Approved, 2 Conditional, 2 Prospective, 1 Suspended; documents: 3 expired, 1 expiring within 30 days, \d+ required but missing; evaluations: 5 overdue, \d+ due within 30 days; audit checklist: 6 of 9 checks show a gap/
    );
  });

  it("no snapshot and no supplier rules for a user without supplier access", async () => {
    const block = await buildOrgContextBlock({ organizationId: RK_ORG, identity: tom, knowledge: null, registers: registers() });
    expect(block).not.toMatch(/Approved supplier list:/);
    expect(systemOf((await ask(priya, "hello")).first)).toContain("Suppliers and contractors (the approved supplier list, ASL)");
    expect(systemOf((await ask(tom, "hello")).first)).not.toContain("Suppliers and contractors (the approved supplier list, ASL)");
  });

  it("a real reference is read first with get_supplier", async () => {
    const { first } = await ask(priya, `Is ${SUPPLIER_REF.castle} still approved?`);
    expect(forcedCalls(first)).toEqual([
      expect.objectContaining({ name: "get_supplier", arguments: JSON.stringify({ reference: SUPPLIER_REF.castle }) }),
    ]);
    expect(toolText(first)).toContain("Castle Steel Stockholders");
  });

  it("a reference that is not this organisation's supplier is left to the model", async () => {
    expect(forcedCalls((await ask(priya, "What about SUP-099?")).first).map((c) => c.name)).not.toContain("get_supplier");
    // SUP-051 belongs to another organisation.
    expect(forcedCalls((await ask(priya, "What about SUP-051?")).first).map((c) => c.name)).not.toContain("get_supplier");
  });

  it("no reference lookup for a user who cannot read the supplier list", async () => {
    const { first } = await ask(tom, `Is ${SUPPLIER_REF.castle} approved?`);
    expect(forcedCalls(first).map((c) => c.name)).not.toContain("get_supplier");
  });

  it("'can we still use <supplier>' reads the supplier, '<equipment>' stays equipment", async () => {
    const { first } = await ask(priya, "Can we still use Castle Steel?");
    expect(forcedCalls(first)).toEqual([
      expect.objectContaining({ name: "get_supplier", arguments: JSON.stringify({ id: ASL_ID(10) }) }),
    ]);
    const forklift = await ask(priya, "Can we use the forklift today?");
    expect(forcedCalls(forklift.first).map((c) => c.name)).toEqual(["query_assets"]);
  });

  it("the open supplier on the hub is named for get_supplier", async () => {
    const { first } = await ask(priya, "Can we still rely on them?", "ok", {
      surfaceMode: "page",
      pageContext: { pathname: "/suppliers", moduleHint: "suppliers", selectedIds: [{ module: "suppliers", id: ASL_ID(11) }] },
    });
    expect(systemOf(first)).toContain(`a supplier (read it with get_supplier id=${ASL_ID(11)})`);
  });

  it("text a supplier or user typed reaches the model fenced", async () => {
    const { first } = await ask(priya, `Tell me about ${SUPPLIER_REF.sentinel}`);
    const tool = toolText(first);
    const at = tool.indexOf(SUPPLIER_INJECTION_TEXT.slice(0, 30).replace(/"/g, '\\"'));
    expect(at).toBeGreaterThan(-1);
    expect(tool.lastIndexOf("<record_text", at)).toBeGreaterThan(-1);
  });

  it("an invented supplier reference in the answer gets a correction note", async () => {
    const { text } = await ask(priya, `Is ${SUPPLIER_REF.castle} approved?`, `${SUPPLIER_REF.castle} is Approved; SUP-077 is Conditional.`);
    expect(text).toMatch(/not returned by live tools \(SUP-077\)/);
    expect(text).not.toMatch(new RegExp(`\\(${SUPPLIER_REF.castle}`));
  });
});
