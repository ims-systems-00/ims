/**
 * ALICE × Legal register orchestration: clear register asks run the right
 * legal tool first (only for users who can read the register, the compliance
 * permission); on the register page "which items are overdue for review?" is
 * enough; COSHH risk assessments, COSHH training, LOLER inspections, findings,
 * suppliers and ISO standards stay with their own modules; the rules and the
 * page's own line are given only to readers; the open duty is passed to
 * get_legal_duty; duties are remembered by name for follow-ups; invented
 * legal register links are removed; typed text stays fenced.
 * Facts come from helpers/alice-legal-fixture.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { verifyLegalLinks } from "../src/modules/ai/lib/citation-verifier";
import { emptyRetryTool, resolveRegisterForcedTool } from "../src/modules/ai/lib/forced-tools";
import { routeChatIntent } from "../src/modules/ai/lib/intent-router";
import { buildOrgContextBlock } from "../src/modules/ai/lib/org-context";
import { NoOpAiContextAdapter, type AiGptPort } from "../src/modules/ai/ports";
import { createAliceRegisters } from "../src/modules/ai/registers/service";
import { createAiChatThreadRepository } from "../src/modules/ai/repositories/ai-chat-thread.repository";
import {
  ALICE_CHAT_PROMPT_VERSION,
  createAiChatService,
  LEGAL_RULES,
  recentRegisterRecordsBlock,
} from "../src/modules/ai/services/ai-chat.service";
import { ALICE_LEGAL_DRAFT_TOOLS } from "../src/modules/ai/tools/legal-tools";
import type { GptCompleteTurnInput, GptCompleteTurnResult, GptMessage } from "../src/modules/ai/types";
import type { AiContextCard, ChatStreamEvent, StreamChatInput } from "../src/modules/ai/types/chat";
import type { SecurityIdentity } from "../src/security";
import { createMemoryMongo } from "./helpers/memory-mongo";
import {
  DUTY,
  LEGAL_INJECTION_TEXT,
  legalAuthorizer,
  RK_ORG,
  seedAliceLegalFixture,
  USER_PRIYA,
  USER_SAM,
  USER_TOM,
} from "./helpers/alice-legal-fixture";

const priya = { subjectId: USER_PRIYA, organizationId: RK_ORG } as SecurityIdentity;
const sam = { subjectId: USER_SAM, organizationId: RK_ORG } as SecurityIdentity;
const tom = { subjectId: USER_TOM, organizationId: RK_ORG } as SecurityIdentity;

const forced = (q: string, pageHint?: string) => {
  const f = resolveRegisterForcedTool(q, pageHint);
  return f ? { tool: f.name, ...(f.args as Record<string, unknown>) } : null;
};
const legalView = (view: string) => ({ tool: "analytics_legal_register", view });

describe("forced legal register tools for clear asks", () => {
  it.each([
    ["What legislation applies to us?", legalView("by_legislation")],
    ["Which laws are in our legal register?", legalView("by_legislation")],
    ["List our legal duties", legalView("by_legislation")],
    ["Is the legal register ready for the audit (6.1.3 / 9.1.2)?", legalView("review_status")],
    ["Are we ok for 9.1.2 evaluation of compliance?", legalView("review_status")],
    ["When was the legal register last reviewed?", legalView("review_status")],
    ["Is the legal register overdue for review?", legalView("review_status")],
    ["What changed in the legal register this year?", legalView("changes")],
    ["What has been added to the legal register since the last review?", legalView("since_last_review")],
    ["Which legal duties have no evidence linked?", legalView("coverage")],
    ["How is our legal register looking?", legalView("overview")],
    ["Are we compliant with the law?", legalView("overview")],
  ])("%s", (q, expected) => {
    expect(forced(q)).toMatchObject(expected);
  });

  it("'compliant with <law>' reads the duties under the law the user named", () => {
    expect(forced("Are we compliant with COSHH?")).toEqual({ tool: "get_legal_duty", duty: "COSHH" });
    expect(forced("Do we comply with the Fire Safety Order?")).toEqual({ tool: "get_legal_duty", duty: "Fire Safety Order" });
    expect(forced("Are we compliant with the Control of Noise at Work Regulations 2005?")).toEqual({
      tool: "get_legal_duty",
      duty: "Control of Noise at Work Regulations 2005",
    });
  });

  it("on the register page, plain asks are about the register; elsewhere they are not", () => {
    expect(forced("Which items are overdue for review?", "legal_register")).toMatchObject(legalView("review_status"));
    expect(forced("What changed this year?", "legal_register")).toMatchObject(legalView("changes"));
    expect(forced("Which items are overdue for review?")).toBeNull();
    expect(forced("Which items are overdue for review?", "documents")).toBeNull();
    // On the page with no clear ask, the model decides.
    expect(forced("Tell me something useful", "legal_register")).toBeNull();
  });

  it("windows other than this year are left to the model (it fills since/until)", () => {
    expect(forced("What changed in the legal register last year?")?.tool).not.toBe("analytics_legal_register");
    expect(forced("What changed in the legal register in the last 3 months?")?.tool).not.toBe("analytics_legal_register");
  });

  it("leaves standards, risks, training, inspections, findings and suppliers alone", () => {
    const notLegal = (q: string) => expect(String(forced(q)?.tool ?? "none")).not.toMatch(/legal/);
    notLegal("Are we compliant with ISO 45001?");
    notLegal("Are we compliant with clause 8.1?");
    notLegal("Which COSHH risk assessments are overdue?");
    notLegal("Who needs COSHH training?");
    notLegal("When is the LOLER inspection on the crane due?");
    notLegal("Which NCs relate to legal requirements?");
    notLegal("Are our suppliers compliant with the Modern Slavery Act?");
    notLegal("Which controls cover legal requirements?");
    expect(forced("Who can sign off LOLER inspections?")).toMatchObject({ tool: "analytics_inventory" });
  });

  it("an empty legal answer is final: no fallback to the risk list", () => {
    const f = resolveRegisterForcedTool("What legislation applies to us?");
    expect(emptyRetryTool(f, routeChatIntent({ message: "legal risks" }))).toBeNull();
  });
});

describe("legal words route to the legal module", () => {
  it.each([
    ["What legislation applies to us?", "legal"],
    ["Is the legal register ready for the audit?", "legal"],
    ["Are we compliant with COSHH?", "legal"],
    ["What do we hold for COSHH?", "legal"],
    ["Which compliance obligations have no evidence?", "legal"],
    ["Which COSHH risk assessments are overdue?", "risks"],
    ["Who needs COSHH training?", "training"],
    ["Is the LOLER inspection due?", "inventory"],
    ["Where are we weakest in compliance?", "compliance"],
    ["Which audits are overdue?", "audits"],
  ])("%s → %s", (q, module) => {
    expect(routeChatIntent({ message: q }).primaryModule).toBe(module);
  });

  it("the register page is a module hint", () => {
    expect(routeChatIntent({ message: "what needs doing?", pageHint: "legal_register" }).primaryModule).toBe("legal");
  });
});

describe("rules, follow-ups and links", () => {
  it("reports only what the register holds, in the page's words, and names every draft tool", () => {
    for (const w of ["N duties · M without evidence", "Last reviewed", "overdue since", "Linked or Missing", "Lapsed", "Sustained"]) {
      expect(LEGAL_RULES).toContain(w);
    }
    expect(LEGAL_RULES).toMatch(/Never say the organisation is compliant or non-compliant/);
    expect(LEGAL_RULES).toMatch(/never say whether a law applies to it/);
    expect(LEGAL_RULES).toMatch(/give no legal advice/);
    expect(LEGAL_RULES).toMatch(/Never give a percentage, score or rating/);
    expect(LEGAL_RULES).toMatch(/no review date per duty, no compliance status, no history and no reference codes/);
    expect(LEGAL_RULES).toMatch(/never open or fetch an evidence link/);
    expect(LEGAL_RULES).toMatch(/Never remove a duty or evidence, mark the register reviewed or add the common UK duties/);
    expect(LEGAL_RULES).toMatch(/Never invent legislation, a regulation or article, a duty, a date/);
    expect(LEGAL_RULES).toMatch(/Never write a legal register link yourself and never show an id/);
    expect(LEGAL_RULES).toContain("<record_text>");
    for (const t of ALICE_LEGAL_DRAFT_TOOLS) expect(LEGAL_RULES).toContain(t.function.name);
    // Later modules bump the version; the format is what matters here.
    expect(ALICE_CHAT_PROMPT_VERSION).toMatch(/^alice-chat-\d{4}-\d{2}-\d{2}-[a-z-]+$/);
  });

  it("remembers duties by name (they have no reference codes)", () => {
    const block = recentRegisterRecordsBlock([
      {
        role: "assistant",
        citations: [
          { module: "legal_duty", id: DUTY.coshh, reference: null, title: "Hazardous substances assessment", href: `/compliance/legal-register?duty=${DUTY.coshh}` },
        ],
      },
    ] as never);
    expect(block).toContain("Hazardous substances assessment (duty in the legal register)");
    expect(block).toContain("legal register duties by name with get_legal_duty");
  });

  const card = (id: string): AiContextCard =>
    ({ module: "legal_duty", id, reference: null, title: id, href: `/compliance/legal-register?duty=${id}` }) as AiContextCard;

  it("a legal register link the tools did not return loses its link; real ones stay", () => {
    const fake = "7a00000000000000001b9999";
    const answer =
      `[Hazardous substances assessment](/compliance/legal-register?duty=${DUTY.coshh}) has evidence. ` +
      `[Made-up duty](/compliance/legal-register?duty=${fake}) does not, see https://app.example/compliance/legal-register?duty=${fake}&edit=1.`;
    const r = verifyLegalLinks(answer, [card(DUTY.coshh)]);
    expect(r.invented).toEqual([`duty=${fake}`, `duty=${fake}`]);
    expect(r.text).toContain(`[Hazardous substances assessment](/compliance/legal-register?duty=${DUTY.coshh})`);
    expect(r.text).toContain("Made-up duty does not");
    expect(r.text).not.toContain(fake);
    expect(r.text).toMatch(/2 legal register links were not returned by live tools/);
    expect(verifyLegalLinks("No links here.", []).invented).toEqual([]);
  });

  it("a link a tool returned in its result is real even without a card", () => {
    const listed = DUTY.loler;
    const toolText = JSON.stringify({ withoutEvidence: [{ duty: "Thorough examination", href: `/compliance/legal-register?duty=${listed}` }] });
    const answer = `[Thorough examination](/compliance/legal-register?duty=${listed}) has no evidence.`;
    expect(verifyLegalLinks(answer, [], toolText)).toEqual({ text: answer, invented: [] });
    expect(verifyLegalLinks(answer, []).invented).toEqual([`duty=${listed}`]);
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
  const registers = () => createAliceRegisters({ authorizer: legalAuthorizer });

  async function ask(identity: SecurityIdentity, message: string, answer = "ok", extra: Partial<StreamChatInput> = {}) {
    const { gpt, seen } = scriptedGpt([() => say(answer)]);
    const events: ChatStreamEvent[] = [];
    await createAiChatService({
      threads,
      authorizer: legalAuthorizer,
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
  const onPage = (selectedIds: Array<{ module: string; id: string }> = []): Partial<StreamChatInput> => ({
    surfaceMode: "page",
    pageContext: { pathname: "/compliance/legal-register", moduleHint: "legal_register", selectedIds },
  });

  beforeAll(async () => {
    server = await createMemoryMongo("ims_v5_alice_legal_orchestration");
    await mongoose.connect(server.getUri());
    await seedAliceLegalFixture();
  }, 120_000);

  afterAll(async () => {
    await mongoose.disconnect();
    try {
      await server.stop({ doCleanup: true, force: true });
    } catch {
      /* ignore */
    }
  });

  it("the organisation block carries the page's own line and the strip's words", async () => {
    const block = await buildOrgContextBlock({ organizationId: RK_ORG, identity: priya, knowledge: null, registers: registers() });
    expect(block).toMatch(
      /Legal register: Last reviewed \d{1,2} [A-Z][a-z]{2} \d{4} · next review overdue since \d{1,2} [A-Z][a-z]{2} \d{4} · 9 duties · 4 without evidence · Review every 12 months; compliance strip: 6\.1\.3 Lapsed, 9\.1\.2 In progress/
    );
    expect(block).not.toMatch(/Legal register:.*%/);
  });

  it("no line, no legal rules and no forced legal tool for a user without the register", async () => {
    const block = await buildOrgContextBlock({ organizationId: RK_ORG, identity: tom, knowledge: null, registers: registers() });
    expect(block).not.toMatch(/Legal register:/);
    expect(systemOf((await ask(priya, "hello")).first)).toContain("Legal register (legal and other requirements");
    const t = await ask(tom, "What legislation applies to us?");
    expect(systemOf(t.first)).not.toContain("Legal register (legal and other requirements");
    expect(forcedCalls(t.first).map((c) => c.name)).not.toContain("analytics_legal_register");
  });

  it("a read-only user (Sam) still gets the page's line", async () => {
    const block = await buildOrgContextBlock({ organizationId: RK_ORG, identity: sam, knowledge: null, registers: registers() });
    expect(block).toContain("9 duties · 4 without evidence");
  });

  it("'are we compliant with COSHH?' reads the COSHH duties first", async () => {
    const { first } = await ask(priya, "Are we compliant with COSHH?");
    expect(forcedCalls(first)).toEqual([expect.objectContaining({ name: "get_legal_duty", arguments: JSON.stringify({ duty: "COSHH" }) })]);
    const tool = toolText(first);
    expect(tool).toContain("Hazardous substances assessment");
    expect(tool).toContain("Health surveillance for skin exposure");
  });

  it("on the register page, 'which items are overdue for review?' runs the review view", async () => {
    const { first } = await ask(priya, "Which items are overdue for review?", "ok", onPage());
    expect(forcedCalls(first)).toEqual([
      expect.objectContaining({ name: "analytics_legal_register", arguments: JSON.stringify({ view: "review_status" }) }),
    ]);
    expect(systemOf(first)).toContain("primaryModule=legal");
    // The same words in general chat are left to the model.
    const general = await ask(priya, "Which items are overdue for review?");
    expect(forcedCalls(general.first).map((c) => c.name)).not.toContain("analytics_legal_register");
  });

  it("the open duty is named for get_legal_duty", async () => {
    const { first } = await ask(priya, "Is this one in order?", "ok", onPage([{ module: "legal_duty", id: DUTY.loler }]));
    expect(systemOf(first)).toContain(`a duty in the legal register (read it with get_legal_duty id=${DUTY.loler})`);
  });

  it("typed text reaches the model fenced", async () => {
    const { first } = await ask(priya, "Which legal duties have no evidence linked?");
    const tool = toolText(first);
    const at = tool.indexOf(LEGAL_INJECTION_TEXT.slice(0, 30));
    expect(at).toBeGreaterThan(-1);
    expect(tool.lastIndexOf("<record_text", at)).toBeGreaterThan(-1);
  });

  it("an invented legal register link in the answer is removed with a note", async () => {
    const fake = "7a00000000000000001b9999";
    const { text } = await ask(
      priya,
      "Which legal duties have no evidence linked?",
      `[Thorough examination of lifting equipment](/compliance/legal-register?duty=${DUTY.loler}) has none; nor does [Zed](/compliance/legal-register?duty=${fake}).`
    );
    expect(text).toContain(DUTY.loler);
    expect(text).not.toContain(fake);
    expect(text).toMatch(/one legal register link was not returned by live tools/);
  });
});
