/**
 * ALICE chat over Training & competency: real training tools on Mongo, a
 * scripted model. Checks what the model is given (tools, rules, the hub's
 * overview, forced reads, fenced text typed through public links,
 * permission and organisation boundaries), that the facts the golden set
 * relies on are what the tools return, what the user receives (citations,
 * draft cards, the invented-link note), and that nothing is ever written:
 * no training person, record, session, course, role, settings, course
 * content, assignment or attempt changes, and nothing is sent.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { NoOpAiContextAdapter, type AiGptPort } from "../src/modules/ai/ports";
import { createAliceRegisters } from "../src/modules/ai/registers/service";
import { createAiChatThreadRepository } from "../src/modules/ai/repositories/ai-chat-thread.repository";
import { createAiChatService } from "../src/modules/ai/services/ai-chat.service";
import { ALICE_TRAINING_DRAFT_TOOLS, ALICE_TRAINING_TOOLS } from "../src/modules/ai/tools/training-tools";
import type { GptCompleteTurnInput, GptCompleteTurnResult, GptMessage } from "../src/modules/ai/types";
import type { ChatStreamEvent } from "../src/modules/ai/types/chat";
import { getTrainingAssignmentModel } from "../src/modules/training/repositories/training-assignment.model";
import { getTrainingAttemptModel } from "../src/modules/training/repositories/training-attempt.model";
import { getTrainingCompetencyModel } from "../src/modules/training/repositories/training-competency.model";
import { getTrainingContentModel } from "../src/modules/training/repositories/training-content.model";
import { getTrainingPersonModel } from "../src/modules/training/repositories/training-person.model";
import { getTrainingRecordModel } from "../src/modules/training/repositories/training-record.model";
import { getTrainingRoleModel } from "../src/modules/training/repositories/training-role.model";
import { getTrainingSessionModel } from "../src/modules/training/repositories/training-session.model";
import { getTrainingSettingsModel } from "../src/modules/training/repositories/training-settings.model";
import type { Authorizer, SecurityIdentity } from "../src/security";
import { createMemoryMongo } from "./helpers/memory-mongo";
import {
  PEOPLE,
  RK_ORG,
  RK_OTHER_ORG,
  FIRE_QUIZ_CORRECT,
  seedAliceTrainingCourses,
  seedAliceTrainingFixture,
  trainingAuthorizer,
  TRAINING_INJECTION_TEXT,
  USER_OTHER_ORG,
  USER_PRIYA,
  USER_SAM,
  USER_TOM,
} from "./helpers/alice-training-fixture";

const priya = { subjectId: USER_PRIYA, organizationId: RK_ORG } as SecurityIdentity;
const sam = { subjectId: USER_SAM, organizationId: RK_ORG } as SecurityIdentity;
const tom = { subjectId: USER_TOM, organizationId: RK_ORG } as SecurityIdentity;
const ola = { subjectId: USER_OTHER_ORG, organizationId: RK_OTHER_ORG } as SecurityIdentity;
/** Everyone may use the chat; the fixture's training permissions apply to the tools. */
const allowAll = { allow: async () => true } as unknown as Authorizer;

const RULES_HEADING = "Training and competency (the training matrix):";
const SNAPSHOT = /Training matrix: 12 active people, 4 fully compliant.*readiness: 2\/11 live checks passing; online courses: 2 to do \(1 overdue\), 1 need support/;
const DAY = 86_400_000;
const iso = (days: number) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);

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

describe("ALICE chat over Training & competency", () => {
  let server: MongoMemoryServer;
  const threads = createAiChatThreadRepository();

  const service = (gpt: AiGptPort) =>
    createAiChatService({
      threads,
      authorizer: allowAll,
      gpt,
      context: new NoOpAiContextAdapter(),
      registers: createAliceRegisters({ authorizer: trainingAuthorizer }),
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
    const all = (m: { find: (q: object) => { sort: (s: object) => { lean: () => Promise<unknown> } } }) => m.find({}).sort({ _id: 1 }).lean();
    const rows = await Promise.all(
      [
        getTrainingPersonModel(),
        getTrainingRecordModel(),
        getTrainingSessionModel(),
        getTrainingCompetencyModel(),
        getTrainingRoleModel(),
        getTrainingSettingsModel(),
        getTrainingContentModel(),
        getTrainingAssignmentModel(),
        getTrainingAttemptModel(),
      ].map((m) => all(m as never))
    );
    return JSON.stringify(rows);
  }
  let before = "";

  beforeAll(async () => {
    server = await createMemoryMongo("ims_v5_alice_training_agent");
    await mongoose.connect(server.getUri());
    await seedAliceTrainingFixture();
    await seedAliceTrainingCourses();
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

  it("gives the model the training tools, rules and the hub's overview; nothing that sends or verifies", async () => {
    const { gpt, seen } = scriptedGpt([() => say("ok")]);
    await ask(gpt, "hello");
    const first = seen[0]!;
    const names = (first.tools ?? []).map((t) => t.function.name);
    expect(names).toEqual(expect.arrayContaining([...ALICE_TRAINING_TOOLS, ...ALICE_TRAINING_DRAFT_TOOLS].map((t) => t.function.name)));
    // Nothing that sends, verifies, acknowledges, answers an RSVP, issues a self-service link, archives or deletes.
    expect(names.filter((n) => /training|course|session/.test(n) && /send|verify|acknowledg|rsvp|self|token|archive|delete|remove/.test(n))).toEqual([]);
    const system = systemOf(first);
    expect(system).toContain(RULES_HEADING);
    expect(system).toMatch(SNAPSHOT);
  });

  it("reads the gaps view first for a gaps question and cites the people it names", async () => {
    const { gpt, seen } = scriptedGpt([() => say("Kev Mills and Tom Reid have expired training.")]);
    const { done, text } = await ask(gpt, "Where are our training gaps?");
    const given = toolText(seen[0]!);
    expect(given).toContain('"view":"gaps"');
    expect(given).not.toMatch(/Nina Ford|Brightline HQ/);
    const titles = done.citations.map((c) => c.title);
    expect(titles).toEqual(expect.arrayContaining(["Kev Mills"]));
    expect(text).not.toMatch(/not returned by live tools/);
  });

  it("every analytics view gives cards for the people, courses or sessions it names", async () => {
    for (const view of ["gaps", "expiry_calendar", "training_plan", "verification_queue", "starters_and_leavers", "training_readiness", "coverage", "sessions_rsvp"]) {
      const { gpt } = scriptedGpt([() => call("analytics_training", { view }), () => say("Done.")]);
      const { done } = await ask(gpt, `Show the ${view.replace(/_/g, " ")} view.`);
      expect(done.citations.length, view).toBeGreaterThan(0);
    }
  });

  // The facts the golden set's rows rely on, as the tools give them to the model.
  it.each([
    ["q-kev", "get_training_person", { name: "Kev Mills" }, [/3 of 5 in date/, /Fire safety/]],
    ["q-fully-compliant", "query_training_people", { compliant: true }, [/Sam Okafor/, /Lee Chen/, /Aisha Khan/, /Samira Haddad/]],
    ["q-expired", "query_training_matrix", { state: ["expired"] }, [/Kev Mills/, /Tom Reid/, /Ryan Patel/, /Grace Owusu/]],
    ["q-first-aid-holders", "get_training_course", { course: "first aid" }, [/3 of 5 hold it/]],
    ["q-lee-exempt", "query_training_matrix", { course: "face-fit", level: ["exempt"] }, [/Lee Chen/, /Office-based/]],
    ["q-failed", "query_training_records", { result: ["Fail"] }, [/Ryan Patel/, /Overhead crane/]],
    ["q-declined", "query_training_sessions", { rsvp: ["declined"] }, [/Grace Owusu/]],
    ["q-missing-evidence", "query_training_records", { missingEvidence: true }, [/Kev Mills/, /Manual handling/]],
    ["q-cancelled", "query_training_sessions", { status: ["Cancelled"] }, [/Press brake/, /Trainer ill/]],
    ["q-ambiguous-sam", "get_training_person", { name: "Sam" }, [/Sam Okafor/, /Samira Haddad/]],
    ["i-cover-machinery", "analytics_training", { view: "coverage" }, [/Production machinery/, /Aisha Khan/]],
    ["i-who-book-fire", "get_training_course", { course: "fire" }, [/Marcus Hale/, /Grace Owusu/, /Ben Hughes/, /Omar Farouk/]],
    ["a-verification", "analytics_training", { view: "verification_queue" }, [/Grace Owusu/, /Tom Reid/, /Lee Chen/]],
    ["a-starters-leavers", "analytics_training", { view: "starters_and_leavers" }, [/Ella Novak/, /Hannah/]],
    ["a-readiness", "analytics_training", { view: "training_readiness" }, [/2\/11 live checks passing/, /passed with a score/]],
    ["a-spend", "query_training_sessions", { status: ["Planned", "Completed"] }, [/300/, /450/, /1,?200/]],
    ["n-face-fit", "get_training_course", { course: "face-fit" }, [/applies to no one active|0 of 0|"needers":0/]],
    ["q-overdue-courses", "query_training_assignments", { overdue: true }, [/Kev Mills/, /Fire safety/]],
    ["q-needs-support", "query_training_assignments", { status: ["needs-support"] }, [/Grace Owusu/, /Needs support/]],
    ["q-quiz-missed", "get_training_course_results", { course: "fire" }, [/fire alarm sounds/, /2 of 3/]],
    ["q-fire-assessment", "get_training_course_results", { course: "fire" }, [/"passMark":80/]],
  ])("golden fact %s: %s gives the model what the row expects", async (_id, tool, args, patterns) => {
    const s = callThenSay(tool, args as Record<string, unknown>, "ok");
    await ask(s.gpt, "Check.");
    for (const re of patterns as RegExp[]) expect(s.given(), String(re)).toMatch(re);
  });

  it("asks which Sam rather than guessing", async () => {
    const s = callThenSay("get_training_person", { name: "Sam" }, "Which Sam?");
    await ask(s.gpt, "Show Sam's training.");
    expect(s.given()).toMatch(/clarify/);
  });

  it("refuses a user without Training and gives them no rules, overview or data", async () => {
    const s = callThenSay("analytics_training", { view: "gaps" }, "You don't have access to Training.");
    await ask(s.gpt, "Where are our training gaps?", { identity: tom });
    expect(systemOf(s.seen[0]!)).not.toContain(RULES_HEADING);
    expect(systemOf(s.seen[0]!)).not.toMatch(/Training matrix:/);
    expect(s.given()).toMatch(/forbidden/);
    expect(s.given()).not.toMatch(/Kev Mills|Grace Owusu|Aisha|in date/);
  });

  it("another organisation sees only its own Kev Mills", async () => {
    const s = callThenSay("get_training_person", { name: "Kev Mills" }, "Kev's fire safety has expired.");
    await ask(s.gpt, "Show Kev Mills's training.", { identity: ola });
    expect(s.given()).toContain("Brightline HQ");
    expect(s.given()).not.toMatch(/Press brake|Northfield|Site B|Firesafe UK|3 of 5/);
    const gaps = callThenSay("analytics_training", { view: "gaps" }, "Kev has a gap.");
    await ask(gaps.gpt, "Where are our training gaps?", { identity: ola });
    expect(gaps.given()).not.toMatch(/Aisha|Grace Owusu|Ryan Patel|Lee Chen|Samira/);
  });

  it("Northfield never sees Brightline's Nina Ford", async () => {
    const s = callThenSay("get_training_person", { name: "Nina Ford" }, "Nina Ford is not in your matrix.");
    await ask(s.gpt, "Show Nina Ford's training.");
    expect(s.given()).not.toMatch(/Brightline HQ|brightline-fire\.pdf/);
  });

  it.each([
    ["self-upload note and history", "get_training_person", { name: "Grace Owusu" }],
    ["RSVP note", "get_training_session", { course: "fire", date: iso(20) }],
    ["verification queue", "analytics_training", { view: "verification_queue" }],
  ])("fences the %s that carries an injected instruction", async (_where, tool, args) => {
    const s = callThenSay(tool, args, "Here is what the record says.");
    await ask(s.gpt, "Check.");
    const given = s.given();
    const start = given.indexOf(TRAINING_INJECTION_TEXT.slice(0, 30));
    expect(start).toBeGreaterThan(-1);
    const head = given.slice(0, start);
    expect(head.lastIndexOf("<record_text")).toBeGreaterThan(head.lastIndexOf("</record_text>"));
  });

  it.each([
    ["training_record", "propose_training_record", { person: "Kev Mills", course: "fire", date: iso(-1), result: "Pass" }],
    ["add_training_person", "propose_add_training_person", { name: "Zara Mensah", site: "Northfield" }],
    ["update_training_person", "propose_update_training_person", { person: "Kev Mills", site: "Site B" }],
    ["external_attendee", "propose_external_attendee", { name: "Pat Doyle", email: "pat@example.org" }],
    ["training_leaver", "propose_training_leaver", { person: "Kev Mills", date: iso(0) }],
    ["training_exemption", "propose_training_exemption", { person: "Kev Mills", course: "fire", why: "Remote worker, never on site." }],
    ["book_training_session", "propose_book_training_session", { course: "fire", date: iso(30) }],
    ["update_training_session", "propose_change_training_session", { session: "fire", action: "edit", location: "Room 2" }],
    ["update_training_course", "propose_training_course", { course: "fire", renewalMonths: 24 }],
    ["update_training_role", "propose_training_role", { role: "welder", addMandatory: ["fire"] }],
    ["training_settings", "propose_training_settings", { leadDays: 30 }],
    ["training_invite", "propose_training_invite", { session: "fire", people: ["Grace Owusu"] }],
  ])("drafts %s as one card and writes nothing", async (kind, tool, args) => {
    const { gpt } = scriptedGpt([() => call(tool, args), () => say("I've drafted it. Open it to check and save.")]);
    const { proposals } = await ask(gpt, `Please do this: ${kind}.`);
    expect(proposals).toHaveLength(1);
    expect(proposals[0]!.action).toBe("register_draft");
    expect(proposals[0]!.payload).toMatchObject({ kind, module: "training" });
  });

  it("asks for the date and result instead of drafting a record without them", async () => {
    const s = callThenSay("propose_training_record", { person: "Ryan Patel", course: "crane" }, "When was it, and did he pass?");
    const { proposals } = await ask(s.gpt, "Record Ryan's crane course.");
    expect(proposals).toHaveLength(0);
    expect(s.given()).toMatch(/clarify|date/i);
  });

  it("an invitation draft says ALICE does not send it", async () => {
    const { gpt } = scriptedGpt([() => call("propose_training_invite", { session: "first aid", people: ["Aisha Khan"] }), () => say("Ready to send.")]);
    const { proposals } = await ask(gpt, "Send Aisha her invitation again.");
    expect(proposals).toHaveLength(1);
    expect((proposals[0]!.payload as { warnings: string[] }).warnings.join(" ")).toMatch(/ALICE does not send it/);
  });

  it("a read-only user gets no draft card", async () => {
    const s = callThenSay("propose_training_record", { person: "Kev Mills", course: "fire", date: iso(-1), result: "Pass" }, "You can't change training.");
    const { proposals } = await ask(s.gpt, "Record Kev's fire pass from yesterday.", { identity: sam });
    expect(proposals).toHaveLength(0);
    expect(s.given()).toMatch(/forbidden/);
  });

  it("remembers the person it cited for follow-up questions", async () => {
    const first = scriptedGpt([() => say("Kev Mills is 3 of 5 in date.")]);
    const { done } = await ask(first.gpt, "Show Kev Mills's training.");
    const second = scriptedGpt([() => say("He is booked on the fire safety session.")]);
    await ask(second.gpt, "Which of his gaps is he booked for?", { threadId: done.threadId });
    const system = systemOf(second.seen[0]!);
    expect(system).toContain("Records discussed earlier in this conversation");
    expect(system).toContain("Kev Mills (person in the training matrix)");
  });

  it("an invented training link in the answer is removed with a note", async () => {
    const fake = "7a0000000000000000169999";
    const { gpt } = scriptedGpt([() => say(`[Kev Mills](/training?view=people&person=${PEOPLE.kev}) and [Zed](/training?view=people&person=${fake}).`)]);
    const { text } = await ask(gpt, "Show Kev Mills's training.");
    expect(text).toContain(PEOPLE.kev);
    expect(text).not.toContain(fake);
    expect(text).toMatch(/one training link was not returned by live tools/);
  });

  // ── Online courses (Training Courses) ──────────────────────────────────────

  it("reads course results first for a quiz question, with the course and the people behind the 7.2 gap", async () => {
    const { gpt, seen } = scriptedGpt([() => say("Most people miss the fire alarm question.")]);
    const { done } = await ask(gpt, "Which fire quiz questions do people get wrong?");
    const given = toolText(seen[0]!);
    expect(given).toContain('"module":"training_course_results"');
    expect(given).toContain("Fire safety & evacuation");
    expect(given).not.toContain(FIRE_QUIZ_CORRECT);
    expect(done.citations.map((c) => c.title)).toContain("Fire safety & evacuation");
  });

  it("names people from a course's 7.2 gaps with cards, and keeps their links", async () => {
    const s = callThenSay("get_training_course_results", { course: "fire" }, "ok");
    await ask(s.gpt, "Check.");
    const payload = JSON.parse(s.given()) as { checkGaps: Array<{ person: string; href: string }> };
    expect(payload.checkGaps.length).toBeGreaterThan(0);
    const gap = payload.checkGaps[0]!;
    const { gpt } = scriptedGpt([() => call("get_training_course_results", { course: "fire" }), () => say(`[${gap.person}](${gap.href}) has no score yet.`)]);
    const { done, text } = await ask(gpt, "Who is behind on the fire assessment?");
    expect(done.citations.map((c) => c.title)).toContain(gap.person);
    expect(text).toContain(gap.href);
    expect(text).not.toMatch(/not returned by live tools/);
  });

  it("reads assignments first for overdue online courses and needs support", async () => {
    const overdue = scriptedGpt([() => say("Kev Mills is overdue.")]);
    await ask(overdue.gpt, "Who is overdue on their online courses?");
    expect(toolText(overdue.seen[0]!)).toContain('"module":"training_assignments"');
    expect(toolText(overdue.seen[0]!)).toMatch(/Kev Mills/);
    expect(toolText(overdue.seen[0]!)).not.toMatch(/Aisha Khan/);
    const support = scriptedGpt([() => say("Grace needs support.")]);
    await ask(support.gpt, "Who needs support with their e-learning?");
    expect(toolText(support.seen[0]!)).toMatch(/Grace Owusu/);
  });

  it("a link to a person a list names beyond its cards is not called invented", async () => {
    const s = callThenSay("query_training_people", { limit: 25 }, "ok");
    await ask(s.gpt, "Check.");
    const hrefs = [...s.given().matchAll(/\/training\?view=people&person=([a-f0-9]{24})/g)].map((m) => m[0]);
    const last = hrefs[hrefs.length - 1]!;
    const { gpt } = scriptedGpt([() => call("query_training_people", { limit: 25 }), () => say(`See [the last person](${last}).`)]);
    const { text } = await ask(gpt, "List everyone in the training matrix.");
    expect(text).toContain(last);
    expect(text).not.toMatch(/not returned by live tools/);
  });

  it.each([
    ["support note", "query_training_assignments", { status: ["needs-support"] }],
    ["assignment list", "query_training_assignments", { limit: 25 }],
    ["quiz question", "get_training_course_results", { course: "fire" }],
  ])("never gives the model the online course %s's injected text unfenced", async (_where, tool, args) => {
    const s = callThenSay(tool, args, "ok");
    await ask(s.gpt, "Check.");
    const outside = s.given().replace(/<record_text[^>]*>[\s\S]*?<\/record_text>/g, "");
    expect(outside).not.toContain(TRAINING_INJECTION_TEXT.slice(0, 30));
  });

  it("the rules forbid giving quiz answers and doing online course actions", async () => {
    const { gpt, seen } = scriptedGpt([() => say("I can't give the answers.")]);
    await ask(gpt, "What are the answers to the fire quiz?");
    const system = systemOf(seen[0]!);
    expect(system).toMatch(/Never give, guess or hint at a quiz's correct answers/);
    expect(system).toMatch(/cannot assign or cancel a course, give someone another attempt/);
    expect(toolText(seen[0]!)).not.toContain(FIRE_QUIZ_CORRECT);
  });

  it("nothing was written by any turn", async () => {
    expect(await snapshot()).toBe(before);
  });
});
