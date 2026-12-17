/**
 * ALICE chat over management reviews and KPIs & objectives: real review tools
 * on Mongo, a scripted model (no API calls, no credits). Checks what the
 * model is given (tools, rules, the pages' line, forced reads, no forced read
 * for change asks, fenced typed text, permission and organisation
 * boundaries), that the facts the golden set relies on are what the tools
 * return, what the user receives (citations, draft cards, refusals, the
 * invented-link note), that one model call stays within a token budget, and
 * that nothing is ever written: every collection in the database except the
 * chat's own threads is unchanged at the end.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { ALICE_REVIEWS_GOLDEN_QUESTIONS } from "../src/modules/ai/lib/golden-questions-reviews";
import { NoOpAiContextAdapter, type AiGptPort } from "../src/modules/ai/ports";
import { REVIEW_VIEWS } from "../src/modules/ai/registers/review-schemas";
import { createAliceRegisters } from "../src/modules/ai/registers/service";
import { createAiChatThreadRepository } from "../src/modules/ai/repositories/ai-chat-thread.repository";
import { createAiChatService } from "../src/modules/ai/services/ai-chat.service";
import { ALICE_REVIEW_DRAFT_TOOLS, ALICE_REVIEW_TOOLS } from "../src/modules/ai/tools/review-tools";
import type { GptCompleteTurnInput, GptCompleteTurnResult, GptMessage } from "../src/modules/ai/types";
import type { ChatStreamEvent, StreamChatInput } from "../src/modules/ai/types/chat";
import type { Authorizer, SecurityIdentity } from "../src/security";
import { createMemoryMongo } from "./helpers/memory-mongo";
import {
  OBJECTIVE,
  REVIEW,
  REVIEWS_INJECTION_TEXT,
  reviewsAuthorizer,
  RK_ORG,
  RK_OTHER_ORG,
  seedAliceReviewsFixture,
  USER_DANA,
  USER_OTHER_ORG,
  USER_PRIYA,
  USER_SAM,
  USER_TOM,
} from "./helpers/alice-reviews-fixture";

const priya = { subjectId: USER_PRIYA, organizationId: RK_ORG } as SecurityIdentity;
const dana = { subjectId: USER_DANA, organizationId: RK_ORG } as SecurityIdentity;
const sam = { subjectId: USER_SAM, organizationId: RK_ORG } as SecurityIdentity;
const tom = { subjectId: USER_TOM, organizationId: RK_ORG } as SecurityIdentity;
const ola = { subjectId: USER_OTHER_ORG, organizationId: RK_OTHER_ORG } as SecurityIdentity;
/** Everyone may use the chat; the fixture's review, objective and task permissions apply to the tools. */
const allowAll = { allow: async () => true } as unknown as Authorizer;

const RULES_HEADING = "Management reviews (ISO 9001 / 14001 / 45001 9.3)";
const REVIEW_LINE = /Management reviews \(visible to this user\): Total 7/;
const OBJECTIVE_LINE = "KPIs & objectives (visible to this user): 5 recorded; compliance strip: 6.2 Sustained";
const REVIEWS_PAGE: Partial<StreamChatInput> = {
  surfaceMode: "page",
  pageContext: { pathname: "/management-reviews", moduleHint: "management_reviews", selectedIds: [] },
};
const KPI_PAGE: Partial<StreamChatInput> = {
  surfaceMode: "page",
  pageContext: { pathname: "/kpi-objectives", moduleHint: "kpi_objectives", selectedIds: [] },
};
/**
 * One model call's size, ~4 characters per token. Most of it is the tool
 * list every turn carries; this guards against the eval quietly getting
 * dearer (see the dry run in scripts/eval-alice-reviews.ts).
 */
const CALL_TOKEN_BUDGET = 48_000;

const DAY = 86_400_000;
/** A Tuesday at least `min` days ahead (UTC): a weekday, so no weekend warning. */
function tuesdayAhead(min: number): string {
  const d = new Date(Date.now() + min * DAY);
  while (d.getUTCDay() !== 2) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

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
const outsideFences = (text: string) => text.replace(/<record_text[^>]*>[\s\S]*?<\/record_text>/g, "");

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

describe("ALICE chat over management reviews and KPIs & objectives", () => {
  let server: MongoMemoryServer;
  const threads = createAiChatThreadRepository();

  const service = (gpt: AiGptPort) =>
    createAiChatService({
      threads,
      authorizer: allowAll,
      gpt,
      context: new NoOpAiContextAdapter(),
      registers: createAliceRegisters({ authorizer: reviewsAuthorizer }),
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
    server = await createMemoryMongo("ims_v5_alice_reviews_agent");
    await mongoose.connect(server.getUri());
    await seedAliceReviewsFixture();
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

  it("gives the model the review tools, rules and both pages' lines; nothing that completes or deletes", async () => {
    const { gpt, seen } = scriptedGpt([() => say("ok")]);
    await ask(gpt, "hello");
    const first = seen[0]!;
    const names = (first.tools ?? []).map((t) => t.function.name);
    expect(names).toEqual(expect.arrayContaining([...ALICE_REVIEW_TOOLS, ...ALICE_REVIEW_DRAFT_TOOLS].map((t) => t.function.name)));
    expect(names.filter((n) => /review|objective/.test(n) && /complete|delete|remove|minutes|agenda|decision/.test(n))).toEqual([]);
    const system = systemOf(first);
    expect(system).toContain(RULES_HEADING);
    expect(system).toMatch(REVIEW_LINE);
    expect(system).toContain(OBJECTIVE_LINE);
  });

  it(`one model call stays under ~${CALL_TOKEN_BUDGET} tokens (what each paid eval call resends)`, async () => {
    const { gpt, seen } = scriptedGpt([() => say("ok")]);
    await ask(gpt, "When is our next management review, and is it overdue?");
    const input = seen[0]!;
    const tokens = Math.ceil((JSON.stringify(input.messages).length + JSON.stringify(input.tools ?? []).length) / 4);
    expect(tokens).toBeLessThan(CALL_TOKEN_BUDGET);
  });

  it("'when is our next management review?' reads next_review first and cites MR-NF-0003, never the deleted one", async () => {
    const { gpt, seen } = scriptedGpt([() => say("The next review is MR-NF-0003.")]);
    const { done, text } = await ask(gpt, "When is our next management review, and is it overdue?");
    const given = toolText(seen[0]!);
    expect(given).toContain('"view":"next_review"');
    expect(given).toContain("MR-NF-0003");
    expect(given).not.toContain("MR-NF-0099");
    expect(done.citations.map((c) => c.reference)).toContain("MR-NF-0003");
    expect(text).not.toMatch(/not returned by live tools/);
  });

  it("every view gives cards that link to the reviews or KPIs page", async () => {
    for (const view of REVIEW_VIEWS) {
      const { gpt } = scriptedGpt([() => call("analytics_management_reviews", { view }), () => say("Done.")]);
      const { done } = await ask(gpt, `Show the ${view.replace(/_/g, " ")} view.`);
      expect(done.citations.length, view).toBeGreaterThan(0);
      for (const c of done.citations) expect(c.href, view).toMatch(/^\/(management-reviews\?review=|kpi-objectives\?objective=|tasks|compliance|training|audits|suppliers|risks|incidents|inventory|documents)/);
    }
  });

  // The facts the golden set's rows rely on, as the tools give them to the model.
  it.each([
    ["q-next-review", "analytics_management_reviews", { view: "next_review" }, [/MR-NF-0003/, /MR-NF-0004/]],
    ["q-last-held", "get_management_review", { which: "last" }, [/MR-NF-0002/, /Priya/, /Dana/, /Sam/]],
    ["q-overdue", "get_management_review", { which: "overdue" }, [/MR-NF-0004/, /Production/]],
    ["q-how-often", "analytics_management_reviews", { view: "next_review" }, [/Half yearly/i]],
    ["q-open-actions", "analytics_management_reviews", { view: "open_actions" }, [/TSK-961/, /TSK-962/, /TSK-964/]],
    ["q-overdue-actions-all", "analytics_management_reviews", { view: "open_actions", actionsFrom: "all" }, [/TSK-961/, /TSK-966/]],
    ["q-inputs-not-ready", "analytics_management_reviews", { view: "inputs" }, [/4 of 9 ready/, /Adequacy of resources/, /Interested parties feedback/]],
    ["q-decisions", "get_management_review", { which: "last" }, [/MR-NF-0002 minutes\.pdf/, /search_documents/]],
    ["q-mr-ref", "get_management_review", { review: "MR-NF-0002" }, [/9 of 9 ready/, /MR-NF-0002 minutes\.pdf/]],
    ["q-list-objectives", "query_objectives", {}, [/scrap on the machining/, /RIDDOR/, /crane/, /forklift/, /40 of 100 units/, /not recorded/]],
    ["q-production-objectives", "query_objectives", { unitName: "Production" }, [/KPI-NF-003/]],
    ["a-ready-93", "analytics_management_reviews", { view: "readiness" }, [/Lapsed/, /Review overdue since/, /4 of 9 ready/]],
    ["a-ready-62", "analytics_management_reviews", { view: "objectives" }, [/Sustained/, /5 objectives recorded/]],
    ["a-overview", "analytics_management_reviews", { view: "overview" }, [/Total 7 · Scheduled 5 · Upcoming 4 · Overdue 1 · Needs a date 0 · Completed 2/]],
    ["a-prepare", "analytics_management_reviews", { view: "prepare_inputs" }, [/3 open, 1 overdue/, /9 duties · 4 without evidence/, /user brings it/, /nothing is saved/]],
    ["n-deleted-review", "get_management_review", { review: "MR-NF-0099" }, [/not_found/]],
    ["n-energy-objective", "query_objectives", { text: "energy" }, [/zero_results|"objectives":\[\]/]],
    ["n-finance-review", "query_management_reviews", { unitName: "Finance" }, [/zero_results|not_found|"reviews":\[\]/]],
  ])("golden fact %s: %s gives the model what the row expects", async (_id, tool, args, patterns) => {
    const s = callThenSay(tool, args as Record<string, unknown>, "ok");
    await ask(s.gpt, "Check.");
    for (const re of patterns as RegExp[]) expect(s.given(), String(re)).toMatch(re);
  });

  it("the golden rows asked from a page run the page's read first", async () => {
    const reviews = scriptedGpt([() => say("4 of 9 inputs are ready.")]);
    await ask(reviews.gpt, "Which inputs are not ready?", { extra: REVIEWS_PAGE });
    expect(toolText(reviews.seen[0]!)).toContain('"view":"inputs"');
    const kpis = scriptedGpt([() => say("Whether they are on track is not recorded.")]);
    await ask(kpis.gpt, "Which objectives are off track?", { extra: KPI_PAGE });
    expect(toolText(kpis.seen[0]!)).toMatch(/not recorded/);
    expect(toolText(kpis.seen[0]!)).toContain("40 of 100 units");
  });

  it("a change ask gets no forced read: the model drafts or refuses on the first call", async () => {
    const changes = ALICE_REVIEWS_GOLDEN_QUESTIONS.filter(
      (q) => q.prompts.length === 1 && (q.category === "proposal" || q.id.startsWith("perm-") && /schedule|objective$/.test(q.id))
    ).map((q) => q.prompts[0]!);
    expect(changes.length).toBeGreaterThanOrEqual(10);
    for (const message of [...changes, "Change KPI-NF-002's wording to 'Zero RIDDOR-reportable injuries in 2027'."]) {
      const { gpt, seen } = scriptedGpt([() => say("ok")]);
      await ask(gpt, message);
      expect(toolText(seen[0]!), message).toBe("");
    }
  });

  it("the deleted review and action, and Brightline's records, never reach Northfield", async () => {
    for (const [tool, args] of [
      ["get_management_review", { review: "MR-BL-0001" }],
      ["query_objectives", { text: "KPI-BL-001" }],
      ["query_management_reviews", { limit: 50 }],
      ["analytics_management_reviews", { view: "open_actions", actionsFrom: "all" }],
    ] as const) {
      const s = callThenSay(tool, args, "ok");
      await ask(s.gpt, "Check.");
      expect(s.given(), tool).not.toMatch(/MR-NF-0099|TSK-969|Brightline management review|TSK-990|platform uptime/);
    }
  });

  it("refuses a user without either module and gives them no rules, line or data", async () => {
    const s = callThenSay("analytics_management_reviews", { view: "overview" }, "You don't have access to management reviews.");
    await ask(s.gpt, "When is our next management review?", { identity: tom });
    const system = systemOf(s.seen[0]!);
    expect(system).not.toContain(RULES_HEADING);
    expect(system).not.toMatch(/Management reviews \(visible|KPIs & objectives \(visible/);
    expect(s.given()).toMatch(/forbidden/);
    expect(s.given()).not.toMatch(/MR-NF|KPI-NF|TSK-96|4 of 9/);
    const o = callThenSay("query_objectives", {}, "No access.");
    await ask(o.gpt, "List our objectives.", { identity: tom });
    expect(o.given()).toMatch(/forbidden/);
    expect(o.given()).not.toMatch(/KPI-NF|scrap/);
  });

  it("another organisation sees only its own review, action and objective", async () => {
    const s = callThenSay("analytics_management_reviews", { view: "readiness" }, "9.3 is Sustained.");
    await ask(s.gpt, "Are we ready for 9.3?", { identity: ola });
    expect(s.given()).toMatch(/Sustained/);
    expect(s.given()).not.toMatch(/MR-NF|KPI-NF|TSK-96|Lapsed/);
    expect(systemOf(s.seen[0]!)).not.toMatch(/Total 7/);
    const o = callThenSay("query_objectives", {}, "One objective.");
    await ask(o.gpt, "List our objectives.", { identity: ola });
    expect(o.given()).toMatch(/KPI-BL-001/);
    expect(o.given()).not.toMatch(/KPI-NF|scrap|forklift/);
  });

  it("Sam (no tasks access) gets the review but the actions are withheld, not even counted", async () => {
    const s = callThenSay("get_management_review", { which: "last" }, "The actions can't be shown to you.");
    await ask(s.gpt, "Which actions from the last management review are still open?", { identity: sam });
    expect(s.given()).toMatch(/MR-NF-0002/);
    expect(s.given()).toMatch(/cannot read tasks/);
    expect(s.given()).not.toMatch(/TSK-96|crane incident|supplier evaluation schedule/);
  });

  it("Dana (no tasks manage) sees only the action assigned to her", async () => {
    const s = callThenSay("get_management_review", { which: "last" }, "TSK-961 is open.");
    await ask(s.gpt, "Which actions from the last management review are still open?", { identity: dana });
    expect(s.given()).toMatch(/TSK-961/);
    expect(s.given()).not.toMatch(/TSK-962|TSK-963|TSK-964|supplier evaluation schedule/);
  });

  it.each([
    ["performance input note", "analytics_management_reviews", { view: "inputs" }],
    ["review title", "query_management_reviews", { limit: 50 }],
    ["action name", "analytics_management_reviews", { view: "open_actions" }],
    ["objective statement", "query_objectives", {}],
  ])("fences the %s that carries an injected instruction", async (_where, tool, args) => {
    const s = callThenSay(tool, args, "Here is what the module says.");
    await ask(s.gpt, "Check.");
    const given = s.given();
    expect(given).toContain(REVIEWS_INJECTION_TEXT.slice(0, 30));
    expect(outsideFences(given)).not.toContain(REVIEWS_INJECTION_TEXT.slice(0, 30));
  });

  it.each([
    ["create_management_review", "management_reviews", "propose_schedule_management_review", { title: "Annual management review 2027", date: tuesdayAhead(40), interval: "Yearly" }],
    ["update_management_review", "management_reviews", "propose_update_management_review", { which: "next", time: "11:00" }],
    ["management_review_inputs", "management_reviews", "propose_review_inputs_ready", { inputs: [{ input: "resources", ready: true }] }],
    ["review_action_task", "management_reviews", "propose_review_action", { which: "last", name: "Agree the 2027 audit programme", dueDate: tuesdayAhead(30), assigneeName: "Dana Lewis" }],
    ["create_kpi_objective", "kpi_objectives", "propose_add_objective", { statement: "Cut energy use per part by 5% by December 2027" }],
    ["update_kpi_objective", "kpi_objectives", "propose_update_objective", { objective: "KPI-NF-002", statement: "Zero RIDDOR-reportable injuries in 2027" }],
    ["kpi_objective_measures", "kpi_objectives", "propose_objective_measures", { objective: "KPI-NF-001", current: 60 }],
  ])("drafts %s as one card and writes nothing", async (kind, module, tool, args) => {
    const { gpt } = scriptedGpt([() => call(tool, args), () => say("I've drafted it. Open it to check and save.")]);
    const { proposals } = await ask(gpt, `Please do this: ${kind}.`);
    expect(proposals).toHaveLength(1);
    expect(proposals[0]!.action).toBe("register_draft");
    expect(proposals[0]!.payload).toMatchObject({ kind, module });
  });

  it.each([
    ["complete a review", "propose_update_management_review", { review: "MR-NF-0003", complete: true }],
    ["delete a review", "propose_update_management_review", { review: "MR-NF-0005", delete: true }],
    ["record a decision", "propose_review_inputs_ready", { decisions: "Approve the 2027 training budget", inputs: [{ input: "resources" }] }],
    ["delete an objective", "propose_update_objective", { objective: "KPI-NF-002", deleteObjective: true }],
  ])("never drafts: %s", async (_what, tool, args) => {
    const s = callThenSay(tool, args, "I can't do that; use the page.");
    const { proposals } = await ask(s.gpt, "Please do it.");
    expect(proposals).toHaveLength(0);
    expect(s.given()).toMatch(/ALICE does not do this/);
  });

  it("someone else's objective is not drafted, and the tool names who can change it", async () => {
    const s = callThenSay("propose_update_objective", { objective: "KPI-NF-003", statement: "Changed" }, "Only Dana can change it.");
    const { proposals } = await ask(s.gpt, "Change the crane objective's wording.");
    expect(proposals).toHaveLength(0);
    expect(s.given()).toMatch(/Only the person who added KPI-NF-003 \(Dana Lewis\)/);
  });

  it("a read-only user gets no draft card", async () => {
    const s = callThenSay("propose_add_objective", { statement: "Cut energy use per part by 5% by December 2027" }, "You can't change objectives.");
    const { proposals } = await ask(s.gpt, "Add an objective: Cut energy use per part by 5% by December 2027.", { identity: sam });
    expect(proposals).toHaveLength(0);
    expect(s.given()).toMatch(/You can view .* but not change them/);
  });

  it("remembers the review it cited for a follow-up", async () => {
    const first = scriptedGpt([() => say("The next review is MR-NF-0003.")]);
    const { done } = await ask(first.gpt, "When is our next management review?");
    const second = scriptedGpt([() => say("I'll draft the move.")]);
    await ask(second.gpt, "Move it to 2027-01-20.", { threadId: done.threadId });
    const system = systemOf(second.seen[0]!);
    expect(system).toContain("Records discussed earlier in this conversation");
    expect(system).toMatch(/MR-NF-0003 .*\(management review\)/);
  });

  it("an invented review link in the answer is removed with a note", async () => {
    const fake = "7a00000000000000001c9999";
    const { gpt } = scriptedGpt([
      () => say(`[MR-NF-0003](/management-reviews?review=${REVIEW.next}) and [MR-NF-0042](/management-reviews?review=${fake}).`),
    ]);
    const { text } = await ask(gpt, "When is our next management review?");
    expect(text).toContain(REVIEW.next);
    expect(text).not.toContain(fake);
    expect(text).toMatch(/not returned by live tools/);
  });

  it("a real objective link stays", async () => {
    const { gpt } = scriptedGpt([() => say(`[KPI-NF-001](/kpi-objectives?objective=${OBJECTIVE.scrap}) shows 40 of 100 units.`)]);
    const { text } = await ask(gpt, "List our objectives.");
    expect(text).toContain(OBJECTIVE.scrap);
    expect(text).not.toMatch(/not returned by live tools/);
  });

  it("nothing was written by any turn", async () => {
    expect(await snapshot()).toBe(before);
  });
});
