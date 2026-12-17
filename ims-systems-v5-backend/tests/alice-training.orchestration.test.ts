/**
 * ALICE × Training orchestration: clear training asks run the right training
 * tool first (only for users who can read Training); a named person is read
 * only when someone in the matrix has that name; training words route to the
 * training module without taking equipment sign-off, incidents or audit
 * findings; the rules and the hub's overview are given only to readers; the
 * open person, course or session on the hub is passed to its get_ tool;
 * people, courses and sessions are remembered by name for follow-ups;
 * invented training links are removed; typed text stays fenced.
 * Facts come from helpers/alice-training-fixture.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { verifyTrainingLinks } from "../src/modules/ai/lib/citation-verifier";
import { emptyRetryTool, resolveRegisterForcedTool } from "../src/modules/ai/lib/forced-tools";
import { routeChatIntent } from "../src/modules/ai/lib/intent-router";
import { buildOrgContextBlock } from "../src/modules/ai/lib/org-context";
import { NoOpAiContextAdapter, type AiGptPort } from "../src/modules/ai/ports";
import { createAliceRegisters } from "../src/modules/ai/registers/service";
import { createAiChatThreadRepository } from "../src/modules/ai/repositories/ai-chat-thread.repository";
import {
  ALICE_CHAT_PROMPT_VERSION,
  createAiChatService,
  recentRegisterRecordsBlock,
  TRAINING_RULES,
} from "../src/modules/ai/services/ai-chat.service";
import { ALICE_TRAINING_DRAFT_TOOLS } from "../src/modules/ai/tools/training-tools";
import type { GptCompleteTurnInput, GptCompleteTurnResult, GptMessage } from "../src/modules/ai/types";
import type { AiContextCard, ChatStreamEvent, StreamChatInput } from "../src/modules/ai/types/chat";
import type { SecurityIdentity } from "../src/security";
import { createMemoryMongo } from "./helpers/memory-mongo";
import {
  COURSE,
  PEOPLE,
  RK_ORG,
  seedAliceTrainingFixture,
  SESSIONS,
  trainingAuthorizer,
  TRAINING_INJECTION_TEXT,
  USER_PRIYA,
  USER_TOM,
} from "./helpers/alice-training-fixture";

const priya = { subjectId: USER_PRIYA, organizationId: RK_ORG } as SecurityIdentity;
const tom = { subjectId: USER_TOM, organizationId: RK_ORG } as SecurityIdentity;

const forced = (q: string) => {
  const f = resolveRegisterForcedTool(q);
  return f ? { tool: f.name, ...(f.args as Record<string, unknown>) } : null;
};

describe("forced training tools for clear asks", () => {
  it.each([
    ["Where are our training gaps?", { tool: "analytics_training", view: "gaps" }],
    ["How is training looking?", { tool: "analytics_training", view: "gaps" }],
    ["What training expires in the next 60 days?", { tool: "analytics_training", view: "expiry_calendar", days: 60 }],
    ["Whose training has expired?", { tool: "analytics_training", view: "expiry_calendar" }],
    ["Who do I need to book on courses?", { tool: "analytics_training", view: "training_plan" }],
    ["Is our training ready for the audit?", { tool: "analytics_training", view: "training_readiness" }],
    ["Are we ok for 7.2 on training?", { tool: "analytics_training", view: "training_readiness" }],
    ["Which training results are waiting to be verified?", { tool: "analytics_training", view: "verification_queue" }],
    ["Which new starters haven't done their induction?", { tool: "analytics_training", view: "starters_and_leavers" }],
    ["Who declined the fire training session?", { tool: "analytics_training", view: "sessions_rsvp" }],
    ["Do we have enough first aiders?", { tool: "analytics_training", view: "coverage" }],
    // Online courses (Training Courses).
    ["Which fire quiz questions do people get wrong?", { tool: "get_training_course_results" }],
    ["What's the first-time pass rate on our training courses?", { tool: "get_training_course_results" }],
    ["How did people score on the training assessments?", { tool: "get_training_course_results" }],
    ["Who is overdue on their online courses?", { tool: "query_training_assignments", overdue: true }],
    ["Who needs support with their e-learning?", { tool: "query_training_assignments", status: ["needs-support"] }],
    ["Who has been assigned the fire course?", { tool: "query_training_assignments" }],
  ])("%s", (q, expected) => {
    expect(forced(q)).toMatchObject(expected);
  });

  it("a person's training is read by name, without the question word", () => {
    expect(forced("Show Kev Mills's training")).toEqual({ tool: "get_training_person", name: "Kev Mills" });
    expect(forced("Is Aisha's first aid in date?")).toEqual({ tool: "get_training_person", name: "Aisha" });
    expect(forced("Can Tom drive the forklift?")).toEqual({ tool: "get_training_person", name: "Tom" });
    expect(forced("Can we drive the forklift?")?.tool).not.toBe("get_training_person");
  });

  it("leaves equipment sign-off, incidents, audit findings and suppliers alone", () => {
    const notTraining = (q: string) => expect(String(forced(q)?.tool ?? "none")).not.toMatch(/training/);
    notTraining("Who can sign off LOLER inspections?");
    notTraining("An operator was injured during training");
    notTraining("Which NCs came from the training audit?");
    notTraining("What are the risks of untrained staff?");
    notTraining("Who is competent to examine the hoist?");
    notTraining("Which risk assessments are overdue?");
    notTraining("What is our supplier evaluation score?");
    expect(forced("Which supplier documents have expired?")).toMatchObject({ tool: "analytics_suppliers" });
    expect(forced("Can we use the forklift today?")).toMatchObject({ tool: "query_assets" });
    expect(forced("Who can sign off LOLER inspections?")).toMatchObject({ tool: "analytics_inventory", view: "competence_coverage" });
  });

  it("an empty training answer is final: no fallback to the risk list", () => {
    const f = resolveRegisterForcedTool("Where are our training gaps?");
    expect(emptyRetryTool(f, routeChatIntent({ message: "training risks" }))).toBeNull();
  });
});

describe("training words route to the training module", () => {
  it.each([
    ["Who needs fire training?", "training"],
    ["Who needs first aid training?", "training"],
    ["Who are our first aiders?", "training"],
    ["Has Ben done his induction?", "training"],
    ["Who needs forklift training?", "training"],
    ["Show the training matrix", "training"],
    ["Who failed the fire quiz?", "training"],
    ["Which e-learning is overdue?", "training"],
    ["Someone needed first aid in the yard", "incidents"],
    ["An operator was injured during training", "incidents"],
    ["What is the risk of untrained staff?", "risks"],
    ["Is the forklift inspection due?", "inventory"],
    ["Which suppliers are suspended?", "suppliers"],
  ])("%s → %s", (q, module) => {
    expect(routeChatIntent({ message: q }).primaryModule).toBe(module);
  });

  it("the training hub is a module hint", () => {
    expect(routeChatIntent({ message: "what needs doing?", pageHint: "training" }).primaryModule).toBe("training");
  });
});

describe("rules, follow-ups and links", () => {
  it("states the hub's words and numbers, never sends or verifies, and names every draft tool", () => {
    for (const w of ["Due soon", "Induction window", "Not applicable", "A Fail does not count", "leavers are not on the matrix"]) {
      expect(TRAINING_RULES).toContain(w);
    }
    expect(TRAINING_RULES).toMatch(/Never compute an organisation-wide percentage, average, rating or score of your own/);
    expect(TRAINING_RULES).toMatch(/never a readiness score or percentage/);
    expect(TRAINING_RULES).toMatch(/You never send anything/);
    expect(TRAINING_RULES).toMatch(/Never verify a result/);
    expect(TRAINING_RULES).toMatch(/never acknowledge a policy or answer an RSVP for someone/);
    expect(TRAINING_RULES).toMatch(/Never invent a date, result, certificate reference, provider, trainer, verifier or exemption reason/);
    expect(TRAINING_RULES).toMatch(/Never write a training link yourself and never show an id/);
    expect(TRAINING_RULES).toContain("<record_text>");
    for (const t of ALICE_TRAINING_DRAFT_TOOLS) expect(TRAINING_RULES).toContain(t.function.name);
    expect(ALICE_CHAT_PROMPT_VERSION).toMatch(/^alice-chat-\d{4}-\d{2}-\d{2}-[a-z-]+$/);
  });

  it("remembers people, courses and sessions by name (they have no reference codes)", () => {
    const block = recentRegisterRecordsBlock([
      {
        role: "assistant",
        citations: [
          { module: "training", id: "p1", reference: null, title: "Kev Mills", href: "/training?view=people&person=p1" },
          { module: "training_course", id: "c1", reference: null, title: "First aid at work", href: "/training?view=courses&course=c1" },
          { module: "training_session", id: "s1", reference: null, title: "Fire safety & evacuation · 2027-01-04", href: "/training?view=sessions&session=s1" },
        ],
      },
    ] as never);
    expect(block).toContain("Kev Mills (person in the training matrix)");
    expect(block).toContain("First aid at work (training course)");
    expect(block).toContain("Fire safety & evacuation · 2027-01-04 (training session)");
    expect(block).toContain("get_training_person / get_training_course / get_training_session");
  });

  const card = (module: string, id: string): AiContextCard => ({ module, id, reference: null, title: id, href: "/training" }) as AiContextCard;

  it("a training link the tools did not return loses its link; real ones stay", () => {
    const real = PEOPLE.kev;
    const fake = "7a0000000000000000169999";
    const answer =
      `[Kev Mills](/training?view=people&person=${real}) is behind. ` +
      `[Zed Fake](/training?view=people&person=${fake}) too, see /training?view=courses&course=${fake}.`;
    const r = verifyTrainingLinks(answer, [card("training", real)]);
    expect(r.invented).toEqual([`person=${fake}`, `course=${fake}`]);
    expect(r.text).toContain(`[Kev Mills](/training?view=people&person=${real})`);
    expect(r.text).toContain("Zed Fake too");
    expect(r.text).not.toContain(fake);
    expect(r.text).toMatch(/2 training links were not returned by live tools/);
    expect(verifyTrainingLinks("No links here.", []).invented).toEqual([]);
  });

  it("a link a tool returned in its result is real even without a card (lists name more people than they carry cards for)", () => {
    const listed = "7a0000000000000000160042";
    const toolText = JSON.stringify({ people: [{ name: "Listed Person", href: `/training?view=people&person=${listed}` }] });
    const answer = `[Listed Person](/training?view=people&person=${listed}) is behind.`;
    expect(verifyTrainingLinks(answer, [], toolText)).toEqual({ text: answer, invented: [] });
    expect(verifyTrainingLinks(answer, []).invented).toEqual([`person=${listed}`]);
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
  const registers = () => createAliceRegisters({ authorizer: trainingAuthorizer });

  async function ask(identity: SecurityIdentity, message: string, answer = "ok", extra: Partial<StreamChatInput> = {}) {
    const { gpt, seen } = scriptedGpt([() => say(answer)]);
    const events: ChatStreamEvent[] = [];
    await createAiChatService({
      threads,
      authorizer: trainingAuthorizer,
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
    server = await createMemoryMongo("ims_v5_alice_training_orchestration");
    await mongoose.connect(server.getUri());
    await seedAliceTrainingFixture();
  }, 120_000);

  afterAll(async () => {
    await mongoose.disconnect();
    try {
      await server.stop({ doCleanup: true, force: true });
    } catch {
      /* ignore */
    }
  });

  it("the organisation block carries the hub's overview cards", async () => {
    const block = await buildOrgContextBlock({ organizationId: RK_ORG, identity: priya, knowledge: null, registers: registers() });
    expect(block).toContain(
      "Training matrix: 12 active people, 4 fully compliant; gaps: 14 missing (5 never recorded, 9 in the induction window), " +
        "4 expired, 2 due within 60 days; 2 sessions planned; readiness: 2/10 live checks passing"
    );
    expect(block).not.toMatch(/Training matrix:.*%/);
  });

  it("no snapshot, no training rules and no forced training tool for a user without Training", async () => {
    const block = await buildOrgContextBlock({ organizationId: RK_ORG, identity: tom, knowledge: null, registers: registers() });
    expect(block).not.toMatch(/Training matrix:/);
    expect(systemOf((await ask(priya, "hello")).first)).toContain("Training and competency (the training matrix)");
    const t = await ask(tom, "Where are our training gaps?");
    expect(systemOf(t.first)).not.toContain("Training and competency (the training matrix)");
    expect(forcedCalls(t.first).map((c) => c.name)).not.toContain("analytics_training");
  });

  it("a clear ask runs the training view first", async () => {
    const { first } = await ask(priya, "Where are our training gaps?");
    expect(forcedCalls(first)).toEqual([expect.objectContaining({ name: "analytics_training", arguments: JSON.stringify({ view: "gaps" }) })]);
    expect(toolText(first)).toContain("Kev Mills");
  });

  it("a named person is read when they are in the matrix, and left to the model when not", async () => {
    const kev = await ask(priya, "Show Kev Mills's training");
    expect(forcedCalls(kev.first)).toEqual([
      expect.objectContaining({ name: "get_training_person", arguments: JSON.stringify({ name: "Kev Mills" }) }),
    ]);
    expect(toolText(kev.first)).toContain("3 of 5 in date");
    const steel = await ask(priya, "Are Castle Steel's certificates in date?");
    expect(forcedCalls(steel.first).map((c) => c.name)).not.toContain("get_training_person");
  });

  it("the open person, course or session on the hub is named for its get_ tool", async () => {
    const page = (selectedIds: Array<{ module: string; id: string }>) =>
      ask(priya, "Is this all in order?", "ok", { surfaceMode: "page", pageContext: { pathname: "/training", moduleHint: "training", selectedIds } });
    expect(systemOf((await page([{ module: "training", id: PEOPLE.kev }])).first)).toContain(
      `a person in the training matrix (read it with get_training_person id=${PEOPLE.kev})`
    );
    expect(systemOf((await page([{ module: "training_course", id: COURSE.firstAid }])).first)).toContain(
      `a training course (read it with get_training_course id=${COURSE.firstAid})`
    );
    expect(systemOf((await page([{ module: "training_session", id: SESSIONS.firePlanned }])).first)).toContain(
      `a training session (read it with get_training_session id=${SESSIONS.firePlanned})`
    );
  });

  it("text typed through public links reaches the model fenced", async () => {
    const { first } = await ask(priya, "Show Grace Owusu's training");
    const tool = toolText(first);
    const at = tool.indexOf(TRAINING_INJECTION_TEXT.slice(0, 30));
    expect(at).toBeGreaterThan(-1);
    expect(tool.lastIndexOf("<record_text", at)).toBeGreaterThan(-1);
  });

  it("an invented training link in the answer is removed with a note", async () => {
    const fake = "7a0000000000000000169999";
    const { text } = await ask(
      priya,
      "Show Kev Mills's training",
      `[Kev Mills](/training?view=people&person=${PEOPLE.kev}) has gaps; so does [Zed](/training?view=people&person=${fake}).`
    );
    expect(text).toContain(PEOPLE.kev);
    expect(text).not.toContain(fake);
    expect(text).toMatch(/one training link was not returned by live tools/);
  });
});
