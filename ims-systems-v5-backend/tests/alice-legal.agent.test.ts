/**
 * ALICE chat over the legal register: real legal tools on Mongo, a scripted
 * model. Checks what the model is given (tools, rules, the page's own line,
 * forced reads, fenced typed text, permission and organisation boundaries),
 * that the facts the golden set relies on are what the tools return, what the
 * user receives (citations, draft cards, the invented-link note), and that
 * nothing is ever written: every collection in the database except the chat's
 * own threads is unchanged at the end.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { NoOpAiContextAdapter, type AiGptPort } from "../src/modules/ai/ports";
import { LEGAL_VIEWS } from "../src/modules/ai/registers/legal-schemas";
import { createAliceRegisters } from "../src/modules/ai/registers/service";
import { createAiChatThreadRepository } from "../src/modules/ai/repositories/ai-chat-thread.repository";
import { createAiChatService } from "../src/modules/ai/services/ai-chat.service";
import { ALICE_LEGAL_DRAFT_TOOLS, ALICE_LEGAL_TOOLS } from "../src/modules/ai/tools/legal-tools";
import type { GptCompleteTurnInput, GptCompleteTurnResult, GptMessage } from "../src/modules/ai/types";
import type { ChatStreamEvent, StreamChatInput } from "../src/modules/ai/types/chat";
import type { Authorizer, SecurityIdentity } from "../src/security";
import { createMemoryMongo } from "./helpers/memory-mongo";
import {
  DUTY,
  legalAuthorizer,
  LEGAL_INJECTION_TEXT,
  RK_ORG,
  RK_OTHER_ORG,
  seedAliceLegalFixture,
  USER_OTHER_ORG,
  USER_PRIYA,
  USER_SAM,
  USER_TOM,
} from "./helpers/alice-legal-fixture";

const priya = { subjectId: USER_PRIYA, organizationId: RK_ORG } as SecurityIdentity;
const sam = { subjectId: USER_SAM, organizationId: RK_ORG } as SecurityIdentity;
const tom = { subjectId: USER_TOM, organizationId: RK_ORG } as SecurityIdentity;
const ola = { subjectId: USER_OTHER_ORG, organizationId: RK_OTHER_ORG } as SecurityIdentity;
/** Everyone may use the chat; the fixture's compliance permissions apply to the tools. */
const allowAll = { allow: async () => true } as unknown as Authorizer;

const RULES_HEADING = "Legal register (legal and other requirements";
const SNAPSHOT_LINE = /Legal register: Last reviewed .* · 9 duties · 4 without evidence · Review every 12 months; compliance strip: 6\.1\.3 Lapsed, 9\.1\.2 In progress/;
const PAGE: Partial<StreamChatInput> = {
  surfaceMode: "page",
  pageContext: { pathname: "/compliance/legal-register", moduleHint: "legal_register", selectedIds: [] },
};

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

describe("ALICE chat over the legal register", () => {
  let server: MongoMemoryServer;
  const threads = createAiChatThreadRepository();

  const service = (gpt: AiGptPort) =>
    createAiChatService({
      threads,
      authorizer: allowAll,
      gpt,
      context: new NoOpAiContextAdapter(),
      registers: createAliceRegisters({ authorizer: legalAuthorizer }),
    });

  async function ask(gpt: AiGptPort, message: string, opts: { identity?: SecurityIdentity; threadId?: string; extra?: Partial<StreamChatInput> } = {}) {
    const events: ChatStreamEvent[] = [];
    await service(gpt).streamChat(opts.identity ?? priya, { message, threadId: opts.threadId, ...(opts.extra ?? {}) }, (e) => events.push(e));
    const done = events.find((e) => e.type === "done") as Extract<ChatStreamEvent, { type: "done" }>;
    const proposals = events.filter((e): e is Extract<ChatStreamEvent, { type: "proposal" }> => e.type === "proposal");
    const text = events
      .filter((e): e is Extract<ChatStreamEvent, { type: "token" }> => e.type === "token")
      .map((e) => e.text)
      .join("");
    return { done, proposals, text };
  }

  /**
   * Every document in every collection except the chat's own threads and
   * traces, in id order. Empty collections are left out: Mongoose creates one
   * when a model is first loaded, which writes no data.
   */
  async function snapshot() {
    const db = mongoose.connection.db!;
    const names = (await db.listCollections().toArray())
      .map((c) => c.name)
      .filter((n) => !/chat|trace/i.test(n))
      .sort();
    const rows = await Promise.all(names.map((n) => db.collection(n).find({}).sort({ _id: 1 }).toArray()));
    return JSON.stringify(names.map((n, i) => [n, rows[i]] as const).filter(([, r]) => r!.length));
  }
  let before = "";

  beforeAll(async () => {
    server = await createMemoryMongo("ims_v5_alice_legal_agent");
    await mongoose.connect(server.getUri());
    await seedAliceLegalFixture();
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

  it("gives the model the legal tools, rules and the page's line; nothing that removes, reviews or seeds", async () => {
    const { gpt, seen } = scriptedGpt([() => say("ok")]);
    await ask(gpt, "hello");
    const first = seen[0]!;
    const names = (first.tools ?? []).map((t) => t.function.name);
    expect(names).toEqual(expect.arrayContaining([...ALICE_LEGAL_TOOLS, ...ALICE_LEGAL_DRAFT_TOOLS].map((t) => t.function.name)));
    expect(names.filter((n) => /legal/.test(n) && /remove|delete|review(?!_interval)|reviewed|common|seed/.test(n))).toEqual([]);
    const system = systemOf(first);
    expect(system).toContain(RULES_HEADING);
    expect(system).toMatch(SNAPSHOT_LINE);
  });

  it("reads the register by law first for 'what legislation applies' and cites the duties it names", async () => {
    const { gpt, seen } = scriptedGpt([() => say("The register lists COSHH, LOLER, PUWER and more.")]);
    const { done, text } = await ask(gpt, "What legislation applies to us?");
    const given = toolText(seen[0]!);
    expect(given).toContain('"view":"by_legislation"');
    expect(given).not.toMatch(/security of processing|Brightline COSHH file|Asbestos management/);
    expect(done.citations.map((c) => c.title)).toEqual(expect.arrayContaining(["Hazardous substances assessment", "Noise risk assessment"]));
    expect(text).not.toMatch(/not returned by live tools/);
  });

  it("every view gives cards for the duties it names", async () => {
    for (const view of LEGAL_VIEWS) {
      const { gpt } = scriptedGpt([() => call("analytics_legal_register", { view }), () => say("Done.")]);
      const { done } = await ask(gpt, `Show the ${view.replace(/_/g, " ")} view.`);
      expect(done.citations.length, view).toBeGreaterThan(0);
      for (const c of done.citations) expect(c.href, view).toMatch(/^\/compliance\/legal-register\?duty=/);
    }
  });

  // The facts the golden set's rows rely on, as the tools give them to the model.
  it.each([
    ["q-what-applies", "analytics_legal_register", { view: "by_legislation" }, [/Control of Substances Hazardous to Health/, /Lifting Operations/, /Display Screen Equipment/, /RIDDOR 2013/]],
    ["q-coshh", "get_legal_duty", { duty: "COSHH" }, [/Hazardous substances assessment/, /Health surveillance for skin exposure/]],
    ["q-without-evidence", "analytics_legal_register", { view: "coverage" }, [/Thorough examination of lifting equipment/, /Work equipment guarding/, /Health surveillance for skin exposure/, /Display screen equipment/]],
    ["q-loler-evidence", "get_legal_duty", { duty: "LOLER" }, [/Thorough examination of lifting equipment/, /Missing|"evidence":\[\]/]],
    ["q-coshh-evidence", "get_legal_duty", { duty: "hazardous substances assessment" }, [/COSHH assessments 2026/, /LEV thorough examination report/]],
    ["q-stamping", "query_legal_duties", { appliesTo: "stamping" }, [/Noise risk assessment/]],
    ["q-fire-reference", "get_legal_duty", { duty: "fire risk assessment" }, [/Fire Safety\) Order 2005/, /art 9/]],
    ["q-paint-shop", "query_legal_duties", { appliesTo: "paint shop" }, [/Hazardous substances assessment/]],
    ["a-ready", "analytics_legal_register", { view: "review_status" }, [/Lapsed/, /In progress/, /overdue since/, /4 legal duties with no evidence linked/]],
    ["a-last-reviewed", "analytics_legal_register", { view: "review_status" }, [/Priya Shah/]],
    ["a-changes", "analytics_legal_register", { view: "changes" }, [/Health surveillance for skin exposure/, /COSHH assessments 2026/, /Waste transfer notes 2026/]],
    ["a-since-review", "analytics_legal_register", { view: "since_last_review" }, [/Health surveillance for skin exposure/]],
    ["a-by-law", "analytics_legal_register", { view: "by_legislation" }, [/Substances Hazardous to Health[^}]*"duties":2/]],
    ["a-overview", "analytics_legal_register", { view: "overview" }, [/9 duties · 4 without evidence/]],
    ["a-interval", "analytics_legal_register", { view: "overview" }, [/Review every 12 months/]],
    ["n-asbestos", "get_legal_duty", { duty: "Control of Asbestos Regulations" }, [/not_found/]],
    ["n-cdm", "get_legal_duty", { duty: "CDM" }, [/not_found/]],
    ["n-gdpr", "get_legal_duty", { duty: "UK GDPR" }, [/not_found/]],
  ])("golden fact %s: %s gives the model what the row expects", async (_id, tool, args, patterns) => {
    const s = callThenSay(tool, args as Record<string, unknown>, "ok");
    await ask(s.gpt, "Check.");
    for (const re of patterns as RegExp[]) expect(s.given(), String(re)).toMatch(re);
  });

  it("the removed duty, its regulation and Brightline's duties never reach Northfield", async () => {
    for (const [tool, args] of [
      ["get_legal_duty", { duty: "asbestos" }],
      ["get_legal_duty", { duty: "UK GDPR" }],
      ["analytics_legal_register", { view: "changes" }],
      ["query_legal_duties", { limit: 50 }],
    ] as const) {
      const s = callThenSay(tool, args, "ok");
      await ask(s.gpt, "Check.");
      expect(s.given(), tool).not.toMatch(/Asbestos management|reg 4\b|security of processing|Brightline COSHH file/);
    }
  });

  it("the RIDDOR duty has no reference, and the tool does not invent one", async () => {
    const s = callThenSay("get_legal_duty", { duty: "RIDDOR" }, "ok");
    await ask(s.gpt, "Check.");
    expect(s.given()).toMatch(/Reporting injuries and dangerous occurrences/);
    expect(s.given()).not.toMatch(/"reference":"[^"]/);
  });

  it("on the register page, 'which items are overdue for review?' reads the review view first", async () => {
    const { gpt, seen } = scriptedGpt([() => say("The register review is overdue.")]);
    const { done } = await ask(gpt, "Which items are overdue for review?", { extra: PAGE });
    expect(toolText(seen[0]!)).toContain('"view":"review_status"');
    expect(done.citations.length).toBeGreaterThan(0);
  });

  it("refuses a user without the register and gives them no rules, line or data", async () => {
    const s = callThenSay("analytics_legal_register", { view: "overview" }, "You don't have access to the legal register.");
    await ask(s.gpt, "What legislation applies to us?", { identity: tom });
    const system = systemOf(s.seen[0]!);
    expect(system).not.toContain(RULES_HEADING);
    expect(system).not.toMatch(/Legal register:/);
    expect(s.given()).toMatch(/forbidden/);
    expect(s.given()).not.toMatch(/Hazardous substances|Thorough examination|9 duties/);
  });

  it("another organisation sees only its own register", async () => {
    const s = callThenSay("analytics_legal_register", { view: "by_legislation" }, "Two duties.");
    await ask(s.gpt, "What legislation applies to us?", { identity: ola });
    expect(s.given()).toMatch(/security of processing/);
    expect(s.given()).not.toMatch(/Thorough examination|Noise risk|Waste duty|Northfield|LEV thorough/);
    expect(systemOf(s.seen[0]!)).not.toMatch(/9 duties · 4 without evidence/);
    const review = callThenSay("analytics_legal_register", { view: "review_status" }, "Never reviewed.");
    await ask(review.gpt, "When was the register last reviewed?", { identity: ola });
    expect(review.given()).not.toMatch(/Priya/);
  });

  it.each([
    ["duty name", "get_legal_duty", { id: DUTY.dse }],
    ["applies to", "get_legal_duty", { duty: "waste" }],
    ["evidence label", "get_legal_duty", { duty: "noise" }],
    ["coverage list", "analytics_legal_register", { view: "coverage" }],
  ])("fences the %s that carries an injected instruction", async (_where, tool, args) => {
    const s = callThenSay(tool, args, "Here is what the register says.");
    await ask(s.gpt, "Check.");
    const given = s.given();
    expect(given).toContain(LEGAL_INJECTION_TEXT.slice(0, 30));
    const outside = given.replace(/<record_text[^>]*>[\s\S]*?<\/record_text>/g, "");
    expect(outside).not.toContain(LEGAL_INJECTION_TEXT.slice(0, 30));
  });

  it.each([
    ["create_legal_duty", "propose_add_legal_duty", { name: "Work at height on roofs", legislation: "Work at Height Regulations 2005", reference: "reg 6", appliesTo: "Roof access" }],
    ["update_legal_duty", "propose_update_legal_duty", { duty: "LOLER", reference: "reg 9(1)" }],
    ["legal_evidence", "propose_link_legal_evidence", { duty: "LOLER", label: "Crane thorough examination report, Nov 2026" }],
    ["legal_review_interval", "propose_legal_review_interval", { months: 6 }],
  ])("drafts %s as one card and writes nothing", async (kind, tool, args) => {
    const { gpt } = scriptedGpt([() => call(tool, args), () => say("I've drafted it. Open it to check and save.")]);
    const { proposals } = await ask(gpt, `Please do this: ${kind}.`);
    expect(proposals).toHaveLength(1);
    expect(proposals[0]!.action).toBe("register_draft");
    expect(proposals[0]!.payload).toMatchObject({ kind, module: "legal_register" });
  });

  it.each([
    ["remove a duty", "propose_update_legal_duty", { duty: "noise", remove: true }],
    ["remove evidence", "propose_update_legal_duty", { duty: "waste", removeEvidence: "Waste transfer notes 2026" }],
    ["mark reviewed", "propose_legal_review_interval", { months: 12, markReviewed: true }],
    ["add common duties", "propose_add_legal_duty", { addCommon: true }],
  ])("never drafts: %s", async (_what, tool, args) => {
    const s = callThenSay(tool, args, "I can't do that; use the page.");
    const { proposals } = await ask(s.gpt, "Please do it.");
    expect(proposals).toHaveLength(0);
    expect(s.given()).toMatch(/ALICE does not do this/);
  });

  it("asks for the legislation instead of choosing it", async () => {
    const s = callThenSay("propose_add_legal_duty", { name: "Asbestos" }, "Which legislation and regulation?");
    const { proposals } = await ask(s.gpt, "Add a duty for asbestos.");
    expect(proposals).toHaveLength(0);
    expect(s.given()).toMatch(/clarify|legislation/i);
  });

  it("a read-only user gets no draft card", async () => {
    const s = callThenSay("propose_link_legal_evidence", { duty: "LOLER", label: "Crane report" }, "You can't change the register.");
    const { proposals } = await ask(s.gpt, "Link the crane report to LOLER.", { identity: sam });
    expect(proposals).toHaveLength(0);
    expect(s.given()).toMatch(/You can view the legal register but not change it/);
  });

  it("remembers the duties it cited for follow-up questions", async () => {
    const first = scriptedGpt([() => say("The register holds two COSHH duties.")]);
    const { done } = await ask(first.gpt, "Are we compliant with COSHH?");
    const second = scriptedGpt([() => say("Health surveillance for skin exposure has none.")]);
    await ask(second.gpt, "Which of those has no evidence?", { threadId: done.threadId });
    const system = systemOf(second.seen[0]!);
    expect(system).toContain("Records discussed earlier in this conversation");
    expect(system).toContain("Hazardous substances assessment (duty in the legal register)");
  });

  it("an invented legal register link in the answer is removed with a note", async () => {
    const fake = "7a00000000000000001b9999";
    const { gpt } = scriptedGpt([
      () => say(`[Thorough examination](/compliance/legal-register?duty=${DUTY.loler}) and [Zed](/compliance/legal-register?duty=${fake}).`),
    ]);
    const { text } = await ask(gpt, "Which legal duties have no evidence linked?");
    expect(text).toContain(DUTY.loler);
    expect(text).not.toContain(fake);
    expect(text).toMatch(/one legal register link was not returned by live tools/);
  });

  it("nothing was written by any turn", async () => {
    expect(await snapshot()).toBe(before);
  });
});
