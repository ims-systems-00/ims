/**
 * ALICE × Management reviews and KPIs & objectives orchestration: clear asks
 * run the right review tool first (only for users who can read that module);
 * on the two pages plain asks are enough; risk, document, supplier and legal
 * register reviews, audit and training objectives and supplier KPIs stay with
 * their own modules; MR- / KPI- references are read directly; the rules and
 * the pages' own line go to readers only; the open review or objective is
 * passed to its tool; reviews and objectives are remembered by reference;
 * invented MR- / KPI- references and review / objective links are flagged;
 * typed text stays fenced. Facts come from helpers/alice-reviews-fixture.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { verifyAliceCitations, verifyReviewLinks } from "../src/modules/ai/lib/citation-verifier";
import { emptyRetryTool, isReviewChangeAsk, resolveRegisterForcedTool } from "../src/modules/ai/lib/forced-tools";
import { routeChatIntent } from "../src/modules/ai/lib/intent-router";
import { buildOrgContextBlock } from "../src/modules/ai/lib/org-context";
import { NoOpAiContextAdapter, type AiGptPort } from "../src/modules/ai/ports";
import { createAliceRegisters } from "../src/modules/ai/registers/service";
import { createAiChatThreadRepository } from "../src/modules/ai/repositories/ai-chat-thread.repository";
import {
  ALICE_CHAT_PROMPT_VERSION,
  createAiChatService,
  recentRegisterRecordsBlock,
  REVIEW_RULES,
} from "../src/modules/ai/services/ai-chat.service";
import { ALICE_REVIEW_DRAFT_TOOLS, reviewsFor } from "../src/modules/ai/tools/review-tools";
import type { GptCompleteTurnInput, GptCompleteTurnResult, GptMessage } from "../src/modules/ai/types";
import type { AiContextCard, ChatStreamEvent, StreamChatInput } from "../src/modules/ai/types/chat";
import type { SecurityIdentity } from "../src/security";
import { createMemoryMongo } from "./helpers/memory-mongo";
import {
  OBJECTIVE,
  REVIEW,
  REVIEWS_INJECTION_TEXT,
  reviewsAuthorizer,
  RK_ORG,
  seedAliceReviewsFixture,
  USER_PRIYA,
  USER_SAM,
  USER_TOM,
} from "./helpers/alice-reviews-fixture";

const priya = { subjectId: USER_PRIYA, organizationId: RK_ORG } as SecurityIdentity;
const sam = { subjectId: USER_SAM, organizationId: RK_ORG } as SecurityIdentity;
const tom = { subjectId: USER_TOM, organizationId: RK_ORG } as SecurityIdentity;

const forced = (q: string, pageHint?: string) => {
  const f = resolveRegisterForcedTool(q, pageHint);
  return f ? { tool: f.name, ...(f.args as Record<string, unknown>) } : null;
};
const view = (v: string, extra: Record<string, unknown> = {}) => ({ tool: "analytics_management_reviews", view: v, ...extra });

describe("forced review and objective tools for clear asks", () => {
  it.each([
    ["When is our next management review, and is it overdue?", view("next_review")],
    ["When did we last hold a management review?", view("next_review")],
    ["How often do we hold management reviews?", view("next_review")],
    ["Which actions from the last management review are still open?", view("open_actions")],
    ["Which actions from every management review are overdue?", view("open_actions", { actionsFrom: "all" })],
    ["Which inputs are not ready for the next management review?", view("inputs")],
    ["Prepare the inputs for the next management review", view("prepare_inputs")],
    ["Build the inputs pack for the management review: incidents, audits, suppliers", view("prepare_inputs")],
    ["Are we ready for 9.3?", view("readiness")],
    ["Is the management review ready for the audit?", view("readiness")],
    ["How are our management reviews looking?", view("overview")],
    ["Are we ready for 6.2?", view("objectives")],
  ])("%s", (q, expected) => {
    expect(forced(q)).toMatchObject(expected);
  });

  it("decisions and attendees read the review itself (minutes come from its file)", () => {
    expect(forced("What did we decide at the last management review?")).toEqual({ tool: "get_management_review", which: "last" });
    expect(forced("Who is attending the next management review?")).toEqual({ tool: "get_management_review", which: "next" });
  });

  it("objectives: 'off track' has no stored answer, so the list and its note answer it", () => {
    expect(forced("Which objectives are off track?")).toEqual({ tool: "query_objectives" });
    expect(forced("List our objectives")).toEqual({ tool: "query_objectives" });
    expect(forced("Show our KPIs")).toEqual({ tool: "query_objectives" });
    // A unit the model fills in.
    expect(forced("Which objectives does the workshop have?")).toBeNull();
    expect(forced("What KPIs do we have for the warehouse?")).toBeNull();
  });

  it("an MR- or KPI- reference is read directly, never as an asset tag", () => {
    expect(forced("Show me MR-NF-0002")).toEqual({ tool: "get_management_review", review: "MR-NF-0002" });
    expect(forced("What is the target on kpi-nf-001?")).toEqual({ tool: "query_objectives", text: "KPI-NF-001" });
  });

  it("on the two pages plain asks are enough; elsewhere they are not", () => {
    expect(forced("Which reviews are overdue?", "management_reviews")).toMatchObject(view("next_review"));
    expect(forced("Which inputs are not ready?", "management_reviews")).toMatchObject(view("inputs"));
    expect(forced("List them", "kpi_objectives")).toEqual({ tool: "query_objectives" });
    expect(forced("Which reviews are overdue?")).toBeNull();
    expect(forced("Which reviews are overdue?", "documents")).toBeNull();
    // The legal register page keeps "overdue for review" for the register.
    expect(forced("Which items are overdue for review?", "legal_register")).toMatchObject({ tool: "analytics_legal_register" });
    // On the page with no clear ask, the model decides.
    expect(forced("Tell me something useful", "management_reviews")).toBeNull();
  });

  it("leaves other reviews, other objectives, supplier KPIs and other modules alone", () => {
    const notReview = (q: string, hint?: string) =>
      expect(String(forced(q, hint)?.tool ?? "none")).not.toMatch(/management_review|objectives/);
    notReview("Which risks are overdue for review?");
    notReview("Which documents are due for review?");
    notReview("Is the legal register overdue for review?");
    notReview("When is the supplier review due?");
    notReview("What are the audit objectives for the next internal audit?");
    notReview("List the training objectives for the forklift course");
    notReview("Show supplier KPIs");
    notReview("Which incidents happened since the last management review?");
    notReview("Which risks were discussed at the management review?", "management_reviews");
  });

  it("a change ask forces no read, by the review resolver or any later one (no asset NF-002, no task list)", () => {
    for (const q of [
      "Schedule a yearly management review called 'Annual review 2027' on 15 March 2027.",
      "Move the next management review to 2027-01-20 at 14:00.",
      "Mark the next management review as complete.",
      "Delete the Warehouse management review.",
      "Please add an action from the last management review: 'Agree the audit programme', assigned to Dana Lewis.",
      "Add an objective: Cut energy use per part by 5% by December 2027.",
      "Set the scrap objective's current value to 60.",
      "Change KPI-NF-002's wording to 'Zero RIDDOR-reportable injuries in 2027'.",
      "Can you reschedule MR-NF-0003 to next Tuesday?",
    ]) {
      expect(isReviewChangeAsk(q), q).toBe(true);
      expect(forced(q), q).toBeNull();
    }
    expect(isReviewChangeAsk("Add the review", "management_reviews")).toBe(true);
    // Reads, and change asks about other modules, are not review change asks.
    expect(isReviewChangeAsk("When is our next management review?")).toBe(false);
    expect(isReviewChangeAsk("Add a legal duty for noise")).toBe(false);
    expect(isReviewChangeAsk("Update the audit objectives")).toBe(false);
    expect(isReviewChangeAsk("Add an objective for the training course")).toBe(false);
  });

  it("'the scrap objective', 'our customer satisfaction objective' and 'an objective on energy' are KPIs & objectives asks", () => {
    for (const q of ["How are we doing on the scrap objective?", "What is our customer satisfaction objective?", "Do we have an objective on energy use?"]) {
      expect(forced(q), q).toEqual({ tool: "query_objectives" });
      expect(routeChatIntent({ message: q }).primaryModule, q).toBe("reviews");
    }
    expect(forced("What is the objective of the training course?")).toBeNull();
    expect(routeChatIntent({ message: "What are the audit objectives?" }).primaryModule).toBe("audits");
  });

  it("an empty review answer is final: no fallback to the risk list", () => {
    const f = resolveRegisterForcedTool("When is our next management review?");
    expect(emptyRetryTool(f, routeChatIntent({ message: "management review risks" }))).toBeNull();
  });
});

describe("review words route to the reviews module", () => {
  it.each([
    ["When is our next management review?", "reviews"],
    ["Which actions from the last management review are still open?", "reviews"],
    ["Create a task from the last management review", "reviews"],
    ["Are we ready for 9.3?", "reviews"],
    ["List our objectives", "reviews"],
    ["Which KPIs are off track?", "reviews"],
    ["Show me MR-NF-0002", "reviews"],
    ["Show supplier KPIs", "suppliers"],
    ["What are the audit objectives?", "audits"],
    ["List the training objectives", "training"],
    ["Which risks are overdue for review?", "risks"],
    ["Show high priority tasks", "tasks"],
  ])("%s → %s", (q, module) => {
    expect(routeChatIntent({ message: q }).primaryModule).toBe(module);
  });

  it("both pages are module hints", () => {
    expect(routeChatIntent({ message: "what needs doing?", pageHint: "management_reviews" }).primaryModule).toBe("reviews");
    expect(routeChatIntent({ message: "what needs doing?", pageHint: "kpi_objectives" }).primaryModule).toBe("reviews");
  });

  it("'tasks' in a review ask stays with reviews (the review's actions)", () => {
    expect(routeChatIntent({ message: "Show open tasks from the management review" }).primaryModule).toBe("reviews");
  });
});

describe("rules, follow-ups and references", () => {
  it("reports only what the modules hold, in the pages' words, and names every draft tool", () => {
    for (const w of ["Total, Scheduled, Upcoming, Overdue, Needs a date, Completed", "N of 9 ready", "Lapsed", "Sustained", "current of target unit"]) {
      expect(REVIEW_RULES).toContain(w);
    }
    expect(REVIEW_RULES).toMatch(/what was decided comes only from its minutes file/);
    expect(REVIEW_RULES).toMatch(/whether it is on or off track is not recorded/);
    expect(REVIEW_RULES).toMatch(/never guess their number or names/);
    expect(REVIEW_RULES).toMatch(/Never complete or delete a review/);
    expect(REVIEW_RULES).toMatch(/Build the input pack from my modules/);
    expect(REVIEW_RULES).toMatch(/never give a percentage, score or verdict/);
    expect(REVIEW_RULES).toContain("<record_text>");
    for (const t of ALICE_REVIEW_DRAFT_TOOLS) expect(REVIEW_RULES).toContain(t.function.name);
    expect(ALICE_CHAT_PROMPT_VERSION).toBe("alice-chat-2026-12-17-reviews");
  });

  it("remembers reviews and objectives by reference", () => {
    const block = recentRegisterRecordsBlock([
      {
        role: "assistant",
        citations: [
          { module: "management_review", id: REVIEW.lastHeld, reference: "MR-NF-0002", title: "Management review (half-yearly)", href: `/management-reviews?review=${REVIEW.lastHeld}` },
          { module: "kpi_objective", id: OBJECTIVE.scrap, reference: "KPI-NF-001", title: "Reduce scrap", href: `/kpi-objectives?objective=${OBJECTIVE.scrap}` },
        ],
      },
    ] as never);
    expect(block).toContain("MR-NF-0002 Management review (half-yearly) (management review)");
    expect(block).toContain("KPI-NF-001 Reduce scrap (objective)");
    expect(block).toContain("management reviews (MR-) with get_management_review");
  });

  const card = (module: string, id: string, reference: string, href: string): AiContextCard =>
    ({ module, id, reference, title: reference, href }) as AiContextCard;

  it("an MR- or KPI- reference the tools did not return gets a note; one the user typed may be repeated", () => {
    const cards = [card("management_review", REVIEW.next, "MR-NF-0003", `/management-reviews?review=${REVIEW.next}`)];
    const ok = verifyAliceCitations("MR-NF-0003 is next.", cards);
    expect(ok.invented).toEqual([]);
    const bad = verifyAliceCitations("MR-NF-0003 is next, then MR-NF-0042 and KPI-NF-009.", cards);
    expect(bad.invented).toEqual(["MR-NF-0042", "KPI-NF-009"]);
    expect(bad.sanitizedText).toMatch(/were not returned by live tools/);
    expect(verifyAliceCitations("MR-ZZ-0001 is not one of ours.", [], { alsoAllowed: "show me mr-zz-0001" }).invented).toEqual([]);
  });

  it("a review or objective link the tools did not return loses its link; real ones stay", () => {
    const fake = "7a00000000000000001c9999";
    const answer =
      `[MR-NF-0003](/management-reviews?review=${REVIEW.next}) is next; [MR-NF-0003](/management-reviews?review=${fake}&edit=1) too. ` +
      `[KPI-NF-001](/kpi-objectives?objective=${fake}) is on the page.`;
    const r = verifyReviewLinks(answer, [card("management_review", REVIEW.next, "MR-NF-0003", "")]);
    expect(r.invented).toEqual([`review=${fake}`, `objective=${fake}`]);
    expect(r.text).toContain(`[MR-NF-0003](/management-reviews?review=${REVIEW.next})`);
    expect(r.text).not.toContain(fake);
    expect(r.text).toMatch(/one management review link was not returned by live tools/);
    expect(r.text).toMatch(/one objective link was not returned by live tools/);
    expect(verifyReviewLinks("No links here.", []).invented).toEqual([]);
    // A link a tool listed in its result is real even without a card.
    const listed = `[KPI-NF-002](/kpi-objectives?objective=${OBJECTIVE.riddor})`;
    expect(verifyReviewLinks(listed, [], JSON.stringify({ href: `/kpi-objectives?objective=${OBJECTIVE.riddor}` })).invented).toEqual([]);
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
  const registers = () => createAliceRegisters({ authorizer: reviewsAuthorizer });

  async function ask(identity: SecurityIdentity, message: string, answer = "ok", extra: Partial<StreamChatInput> = {}) {
    const { gpt, seen } = scriptedGpt([() => say(answer)]);
    const events: ChatStreamEvent[] = [];
    await createAiChatService({
      threads,
      authorizer: reviewsAuthorizer,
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
  const onPage = (pathname: string, moduleHint: string, selectedIds: Array<{ module: string; id: string }> = []): Partial<StreamChatInput> => ({
    surfaceMode: "page",
    pageContext: { pathname, moduleHint, selectedIds },
  });

  beforeAll(async () => {
    server = await createMemoryMongo("ims_v5_alice_reviews_orchestration");
    await mongoose.connect(server.getUri());
    await seedAliceReviewsFixture();
  }, 120_000);

  afterAll(async () => {
    await mongoose.disconnect();
    try {
      await server.stop({ doCleanup: true, force: true });
    } catch {
      /* ignore */
    }
  });

  it("the organisation block carries the pages' figures and the strip's words", async () => {
    const block = await buildOrgContextBlock({ organizationId: RK_ORG, identity: priya, knowledge: null, registers: registers() });
    expect(block).toMatch(
      /Management reviews \(visible to this user\): Total 7 · Upcoming 4 · Overdue 1 · Completed 2; next MR-NF-0003 on \d{1,2} [A-Z][a-z]{2} \d{4}; last held \d{1,2} [A-Z][a-z]{2} \d{4}; compliance strip: 9\.3 Lapsed \(Review overdue since/
    );
    expect(block).toContain("KPIs & objectives (visible to this user): 5 recorded; compliance strip: 6.2 Sustained");
    expect(block).not.toMatch(/Management reviews.*%/);
  });

  it("no line, no rules and no forced review tool for a user without either module", async () => {
    const block = await buildOrgContextBlock({ organizationId: RK_ORG, identity: tom, knowledge: null, registers: registers() });
    expect(block).not.toMatch(/Management reviews|KPIs & objectives/);
    expect(systemOf((await ask(priya, "hello")).first)).toContain("Management reviews (ISO 9001 / 14001 / 45001 9.3)");
    for (const q of ["When is our next management review?", "Which objectives are off track?"]) {
      const t = await ask(tom, q);
      expect(systemOf(t.first)).not.toContain("Management reviews (ISO 9001 / 14001 / 45001 9.3)");
      expect(forcedCalls(t.first).map((c) => c.name).join(" ")).not.toMatch(/management_review|objectives/);
    }
  });

  it("a read-only user (Sam) still gets the line", async () => {
    // (Sam cannot start a chat in this fixture: he has read access only, and chatting needs AI create.)
    const block = await buildOrgContextBlock({ organizationId: RK_ORG, identity: sam, knowledge: null, registers: registers() });
    expect(block).toContain("Management reviews (visible to this user): Total 7");
  });

  it("'when is our next management review?' runs next_review first, never the deleted one", async () => {
    const { first } = await ask(priya, "When is our next management review, and is it overdue?");
    expect(forcedCalls(first)).toEqual([
      expect.objectContaining({ name: "analytics_management_reviews", arguments: JSON.stringify({ view: "next_review" }) }),
    ]);
    const tool = toolText(first);
    expect(tool).toContain("MR-NF-0003");
    expect(tool).toContain("MR-NF-0004");
    expect(tool).not.toContain("MR-NF-0099");
    expect(systemOf(first)).toContain("primaryModule=reviews");
  });

  it("on the KPIs page 'which objectives are off track?' lists them with the off-track note", async () => {
    const { first } = await ask(priya, "Which objectives are off track?", "ok", onPage("/kpi-objectives", "kpi_objectives"));
    expect(forcedCalls(first)).toEqual([expect.objectContaining({ name: "query_objectives", arguments: "{}" })]);
    const tool = toolText(first);
    expect(tool).toContain("is not recorded");
    expect(tool).toContain("40 of 100 units");
  });

  it("on the reviews page 'which reviews are overdue?' runs the schedule view; in general chat it does not", async () => {
    const page = await ask(priya, "Which reviews are overdue?", "ok", onPage("/management-reviews", "management_reviews"));
    expect(forcedCalls(page.first).map((c) => c.name)).toEqual(["analytics_management_reviews"]);
    const general = await ask(priya, "Which reviews are overdue?");
    expect(forcedCalls(general.first).map((c) => c.name)).not.toContain("analytics_management_reviews");
  });

  it("the open review and objective are named for their tools; the objective's id stays internal", async () => {
    const r = await ask(priya, "Is this one ready?", "ok", onPage("/management-reviews", "management_reviews", [{ module: "management_review", id: REVIEW.next }]));
    expect(systemOf(r.first)).toContain(`a management review (read it with get_management_review id=${REVIEW.next})`);
    const o = await ask(priya, "What is this one?", "ok", onPage("/kpi-objectives", "kpi_objectives", [{ module: "kpi_objective", id: OBJECTIVE.scrap }]));
    expect(systemOf(o.first)).toContain(`an objective on the KPIs & objectives page (read it with query_objectives id=${OBJECTIVE.scrap})`);

    const reviews = reviewsFor(registers());
    const one = await reviews.queryObjectives(priya, RK_ORG, { id: OBJECTIVE.scrap });
    const p = one.payload as { total: number; objectives: Array<{ reference: string }>; filters: Record<string, unknown> };
    expect(p.total).toBe(1);
    expect(p.objectives[0]!.reference).toBe("KPI-NF-001");
    // The id is in the record's link (as on every card) but never echoed as a filter.
    expect(p.filters).toEqual({});
    // An objective outside the user's scope is not found by id either.
    const brightline = await reviews.queryObjectives(priya, RK_ORG, { id: OBJECTIVE.brightline });
    expect((brightline.payload as { total: number }).total).toBe(0);
  });

  it("typed text reaches the model fenced (input notes)", async () => {
    const { first } = await ask(priya, "Which inputs are not ready for the next management review?");
    expect(forcedCalls(first).map((c) => c.name)).toEqual(["analytics_management_reviews"]);
    const tool = toolText(first);
    const at = tool.indexOf(REVIEWS_INJECTION_TEXT.slice(0, 30));
    expect(at).toBeGreaterThan(-1);
    expect(tool.lastIndexOf("<record_text", at)).toBeGreaterThan(-1);
  });

  it("an invented review link and an invented MR- reference in the answer are flagged", async () => {
    const fake = "7a00000000000000001c9999";
    const { text } = await ask(
      priya,
      "When is our next management review?",
      `[MR-NF-0003](/management-reviews?review=${REVIEW.next}) is next; [another](/management-reviews?review=${fake}) and MR-NF-0042 too.`
    );
    expect(text).toContain(REVIEW.next);
    expect(text).not.toContain(fake);
    expect(text).toMatch(/one management review link was not returned by live tools/);
    expect(text).toMatch(/not returned by live tools \(MR-NF-0042\)/);
  });
});
