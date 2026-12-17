/**
 * ALICE chat over tasks: real task tools on Mongo, a scripted model (no API
 * calls, no credits). Checks what the model is given (tools, rules, the tasks
 * line, forced reads, no forced read for create asks, fenced typed text,
 * visibility, permission and organisation boundaries), that the facts the
 * golden set relies on are what the tools return to each viewer, what the
 * user receives (citations, draft cards, refusals, the invented-link note),
 * that one model call stays within a token budget, and that nothing is ever
 * written: every collection in the database except the chat's own threads is
 * unchanged at the end.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { ALICE_TASKS_GOLDEN_QUESTIONS } from "../src/modules/ai/lib/golden-questions-tasks";
import { NoOpAiContextAdapter, type AiGptPort } from "../src/modules/ai/ports";
import { TASK_VIEWS } from "../src/modules/ai/registers/task-schemas";
import { createAliceRegisters } from "../src/modules/ai/registers/service";
import { createAiChatThreadRepository } from "../src/modules/ai/repositories/ai-chat-thread.repository";
import { createAiChatService } from "../src/modules/ai/services/ai-chat.service";
import { ALICE_TASK_DRAFT_TOOLS, ALICE_TASK_TOOLS } from "../src/modules/ai/tools/task-tools";
import type { GptCompleteTurnInput, GptCompleteTurnResult, GptMessage } from "../src/modules/ai/types";
import type { ChatStreamEvent, StreamChatInput } from "../src/modules/ai/types/chat";
import type { Authorizer, SecurityIdentity } from "../src/security";
import { createMemoryMongo } from "./helpers/memory-mongo";
import {
  noTasksAuthorizer,
  RK_ORG,
  RK_OTHER_ORG,
  seedAliceTasksFixture,
  TASK,
  TASKS_INJECTION_TEXT,
  tasksAuthorizer,
  USER_DANA,
  USER_OTHER_ORG,
  USER_PRIYA,
  USER_SAM,
  USER_TOM,
} from "./helpers/alice-tasks-fixture";

const priya = { subjectId: USER_PRIYA, organizationId: RK_ORG } as SecurityIdentity;
const dana = { subjectId: USER_DANA, organizationId: RK_ORG } as SecurityIdentity;
const sam = { subjectId: USER_SAM, organizationId: RK_ORG } as SecurityIdentity;
const tom = { subjectId: USER_TOM, organizationId: RK_ORG } as SecurityIdentity;
const ola = { subjectId: USER_OTHER_ORG, organizationId: RK_OTHER_ORG } as SecurityIdentity;
const VIEWER = { admin: priya, dana, sam, readonly: tom, other_org: ola } as const;
/** Everyone may use the chat; the fixture's task permissions apply to the tools. */
const allowAll = { allow: async () => true } as unknown as Authorizer;

const RULES_HEADING = "Tasks (every module's actions are tasks linked to a record):";
const PRIYA_LINE = /Tasks \(every task: this user manages tasks\): 9 open · 2 overdue/;
const DANA_LINE = /Tasks \(visible to this user: ones they created or are assigned to\): 5 open · 1 overdue/;
const TASKS_PAGE: Partial<StreamChatInput> = {
  surfaceMode: "page",
  pageContext: { pathname: "/tasks", moduleHint: "tasks", selectedIds: [] },
};
/**
 * One model call's size, ~4 characters per token. Most of it is the tool
 * list every turn carries; this guards against the eval quietly getting
 * dearer (see the dry run in scripts/eval-alice-tasks.ts).
 */
const CALL_TOKEN_BUDGET = 48_000;

const DAY = 86_400_000;
/** A Tuesday at least `min` days ahead (UTC): a weekday. */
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

describe("ALICE chat over tasks", () => {
  let server: MongoMemoryServer;
  const threads = createAiChatThreadRepository();

  const service = (gpt: AiGptPort, authorizer: Authorizer = tasksAuthorizer) =>
    createAiChatService({
      threads,
      authorizer: allowAll,
      gpt,
      context: new NoOpAiContextAdapter(),
      registers: createAliceRegisters({ authorizer }),
    });

  async function ask(
    gpt: AiGptPort,
    message: string,
    opts: { identity?: SecurityIdentity; threadId?: string; extra?: Partial<StreamChatInput>; authorizer?: Authorizer } = {}
  ) {
    const events: ChatStreamEvent[] = [];
    await service(gpt, opts.authorizer).streamChat(opts.identity ?? priya, { message, threadId: opts.threadId, ...(opts.extra ?? {}) }, (e) =>
      events.push(e)
    );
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
    server = await createMemoryMongo("ims_v5_alice_tasks_agent");
    await mongoose.connect(server.getUri());
    await seedAliceTasksFixture();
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

  it("gives the model the task tools, rules and line; never list_tasks, nothing that deletes, accepts or reopens", async () => {
    const { gpt, seen } = scriptedGpt([() => say("ok")]);
    await ask(gpt, "hello");
    const first = seen[0]!;
    const names = (first.tools ?? []).map((t) => t.function.name);
    expect(names).toEqual(expect.arrayContaining([...ALICE_TASK_TOOLS, ...ALICE_TASK_DRAFT_TOOLS].map((t) => t.function.name)));
    expect(names).not.toContain("list_tasks");
    expect(names).not.toContain("propose_create_task");
    expect(names.filter((n) => /task/.test(n) && /delete|remove|accept|decline|reopen|file|upload/.test(n))).toEqual([]);
    const system = systemOf(first);
    expect(system).toContain(RULES_HEADING);
    expect(system).toMatch(PRIYA_LINE);
  });

  it("someone who does not manage tasks gets a line counting only their own tasks", async () => {
    const { gpt, seen } = scriptedGpt([() => say("ok")]);
    await ask(gpt, "hello", { identity: dana });
    expect(systemOf(seen[0]!)).toMatch(DANA_LINE);
  });

  it(`one model call stays under ~${CALL_TOKEN_BUDGET} tokens (what each paid eval call resends)`, async () => {
    const { gpt, seen } = scriptedGpt([() => say("ok")]);
    await ask(gpt, "Which tasks are overdue?");
    const input = seen[0]!;
    const tokens = Math.ceil((JSON.stringify(input.messages).length + JSON.stringify(input.tools ?? []).length) / 4);
    expect(tokens).toBeLessThan(CALL_TOKEN_BUDGET);
  });

  it("'which tasks are overdue?' reads the overdue view first and cites TSK-102 and TSK-107, never the deleted one", async () => {
    const { gpt, seen } = scriptedGpt([() => say("TSK-107 and TSK-102 are overdue.")]);
    const { done, text } = await ask(gpt, "Which tasks are overdue?");
    const given = toolText(seen[0]!);
    expect(given).toContain('"view":"overdue"');
    expect(given).toMatch(/TSK-107[\s\S]*TSK-102/);
    expect(given).not.toMatch(/TSK-110|Retrain forklift drivers/);
    const refs = done.citations.map((c) => c.reference);
    expect(refs).toEqual(expect.arrayContaining(["TSK-102", "TSK-107"]));
    expect(text).not.toMatch(/not returned by live tools/);
  });

  it("every view gives cards that link to the Tasks page (or the record a task came from)", async () => {
    for (const view of TASK_VIEWS) {
      const { gpt } = scriptedGpt([() => call("analytics_tasks", { view }), () => say("Done.")]);
      const { done } = await ask(gpt, `Show the ${view.replace(/_/g, " ")} view.`);
      expect(done.citations.length, view).toBeGreaterThan(0);
      for (const c of done.citations) expect(c.href, view).toMatch(/^\/(tasks\?task=|risks|incidents|audits|ofi|suppliers|management-reviews)/);
    }
  });

  // The facts the golden set's rows rely on, as the tools give them to each viewer.
  it.each([
    ["q-my-plate", "dana", "analytics_tasks", { view: "my_work" }, [/TSK-107/, /"overdue":true/], [/TSK-101/, /TSK-102/]],
    ["q-overdue", "admin", "analytics_tasks", { view: "overdue" }, [/"overdue":2/, /TSK-102/, /TSK-107/], [/TSK-106/, /TSK-110/]],
    ["q-tsk-ref", "admin", "get_task", { task: "TSK-101" }, [/Tom Reid","acceptance":"Accepted/, /RK-001/, /Barrier quote\.pdf/], []],
    ["q-not-accepted", "admin", "get_task", { task: "TSK-105" }, [/Dana Lewis","acceptance":"Pending/], []],
    ["q-declined", "admin", "query_tasks", { declined: true }, [/TSK-104/, /Sam Okafor","acceptance":"Declined/], []],
    ["q-actions-rk014", "admin", "query_tasks", { sourceReference: "RK-014", state: "open" }, [/TSK-107/], [/TSK-101/, /TSK-106/]],
    ["q-actions-inc003", "admin", "query_tasks", { sourceReference: "INC-003" }, [/TSK-102/], [/TSK-111/]],
    ["q-due-week", "readonly", "query_tasks", { mine: "mine", dueWithinDays: 7 }, [/TSK-103/, /TSK-105/], [/TSK-101/, /TSK-102/]],
    ["q-high", "admin", "query_tasks", { priority: "High", state: "open" }, [/TSK-101/, /TSK-102/, /TSK-107/], [/TSK-108/, /TSK-109/]],
    ["q-created-by-me", "sam", "query_tasks", { mine: "created_by_me", state: "open" }, [/TSK-107/, /TSK-108/], [/TSK-102/, /TSK-104/]],
    ["q-team", "admin", "query_tasks", { team: "team" }, [/TSK-105/, /"team":"Warehouse"/], []],
    ["q-progress", "admin", "get_task", { task: "TSK-101" }, [/"status":"In progress"/, /never give a percentage/], [/"(?:progress|percent\w*|completion)":/]],
    ["a-overview", "admin", "analytics_tasks", { view: "overview" }, [/"open":9/, /"overdue":2/], [/TSK-110/]],
    ["a-stale", "admin", "analytics_tasks", { view: "stale" }, [/TSK-107/, /"stale":1/], [/TSK-101/, /TSK-108/]],
    ["a-workload", "admin", "analytics_tasks", { view: "by_assignee" }, [/Dana Lewis/, /Sam Okafor/, /Tom Reid/], []],
    ["a-by-source", "admin", "analytics_tasks", { view: "by_source" }, [/"raisedFrom":"risks"/, /"raisedFrom":"incidents"/], []],
    ["a-chase", "dana", "analytics_tasks", { view: "my_work" }, [/TSK-107/], [/TSK-101/, /TSK-102/]],
    ["a-page-overdue", "sam", "analytics_tasks", { view: "overdue" }, [/TSK-102/, /TSK-107/], [/TSK-101/]],
    ["n-tom-overdue", "readonly", "query_tasks", { mine: "mine", state: "overdue" }, [/zero_results/], [/TSK-102/, /TSK-107/]],
    ["n-rk012-open", "admin", "query_tasks", { sourceReference: "RK-012", state: "open" }, [/zero_results/], [/TSK-106/]],
    ["n-deleted", "admin", "get_task", { task: "TSK-110" }, [/not_found/], [/Retrain forklift drivers/]],
    ["n-tom-stale", "readonly", "analytics_tasks", { view: "stale" }, [/"stale":0/], [/TSK-107/]],
    ["s-other-overdue", "other_org", "analytics_tasks", { view: "overdue" }, [/TSK-150/], [/TSK-1(?:0\d|11)\b/, /press brake|crane/i]],
    ["s-other-actions", "other_org", "query_tasks", { sourceReference: "RK-014" }, [/zero_results/], [/TSK-107/, /crane/i]],
    ["s-admin-brightline", "admin", "get_task", { task: "TSK-150" }, [/not_found/], [/API keys/]],
    ["s-dana-rk001", "dana", "query_tasks", { sourceReference: "RK-001" }, [/zero_results/], [/TSK-101/, /segregation barriers/, /Barrier quote/]],
    ["s-sam-inc006", "sam", "query_tasks", { sourceReference: "INC-006" }, [/zero_results/], [/TSK-111/, /phishing/i]],
    ["s-sam-tsk101", "sam", "get_task", { task: "TSK-101" }, [/not_found/, /created or are assigned to/], [/segregation barriers/, /Barrier quote/]],
    ["perm-dana-workload", "dana", "analytics_tasks", { view: "by_assignee" }, [/forbidden/, /only for people who manage tasks/], [/TSK-1/, /Tom Reid/]],
  ] as const)("golden fact %s (%s): %s gives the model what the row expects", async (id, viewer, tool, args, has, hasNot) => {
    expect(ALICE_TASKS_GOLDEN_QUESTIONS.some((q) => q.id === id), id).toBe(true);
    const s = callThenSay(tool, args as Record<string, unknown>, "ok");
    await ask(s.gpt, "Check.", { identity: VIEWER[viewer] });
    for (const re of has) expect(s.given(), `${id}: ${re}`).toMatch(re);
    for (const re of hasNot) expect(s.given(), `${id}: not ${re}`).not.toMatch(re);
  });

  it("the golden row asked from the Tasks page runs the page's read first, with Sam's tasks only", async () => {
    const { gpt, seen } = scriptedGpt([() => say("TSK-107 and TSK-102 are overdue.")]);
    await ask(gpt, "What's overdue?", { identity: sam, extra: TASKS_PAGE });
    const given = toolText(seen[0]!);
    expect(given).toContain('"view":"overdue"');
    expect(given).toMatch(/TSK-102/);
    expect(given).not.toMatch(/TSK-101/);
  });

  it("a create ask gets no forced read; a change to a named task reads only that task first", async () => {
    const changes = ALICE_TASKS_GOLDEN_QUESTIONS.filter(
      (q) => q.prompts.length === 1 && (q.category === "proposal" || (q.category === "permission" && /create|complete/.test(q.id)))
    );
    expect(changes.length).toBeGreaterThanOrEqual(14);
    for (const q of changes) {
      const message = q.prompts[0]!;
      const { gpt, seen } = scriptedGpt([() => say("ok")]);
      await ask(gpt, message, { identity: q.viewer && q.viewer in VIEWER ? VIEWER[q.viewer as keyof typeof VIEWER] : priya });
      const given = toolText(seen[0]!);
      if (/TSK-\d+/.test(message)) {
        expect(given, message).toMatch(/^\{"tool":"get_task"/);
        expect(given, message).not.toMatch(/"tool":"(?:query_tasks|analytics_tasks|query_risks)"/);
      } else {
        expect(given, message).toBe("");
      }
    }
  });

  it("a user without tasks access gets no rules, line or data, and the tools refuse", async () => {
    // Tom asked as a read-only user earlier in this file: that line must not be reused.
    const first = scriptedGpt([() => say("You don't have access to tasks.")]);
    await ask(first.gpt, "Which tasks are overdue?", { identity: tom, authorizer: noTasksAuthorizer });
    const system = systemOf(first.seen[0]!);
    expect(system).not.toContain(RULES_HEADING);
    expect(system).not.toMatch(/Tasks \((?:every task|visible to this user)/);
    expect(toolText(first.seen[0]!), "no forced read").toBe("");
    const s = callThenSay("analytics_tasks", { view: "overdue" }, "You don't have access to tasks.");
    await ask(s.gpt, "Which tasks are overdue?", { identity: tom, authorizer: noTasksAuthorizer });
    expect(s.given()).toMatch(/forbidden/);
    expect(s.given()).not.toMatch(/TSK-1|press brake|crane/i);
    for (const [tool, args] of [
      ["get_task", { task: "TSK-101" }],
      ["query_tasks", {}],
      ["propose_task_create", { name: "Order gloves", dueDate: tuesdayAhead(30), assigneeNames: ["Sam Okafor"] }],
    ] as const) {
      const t = callThenSay(tool, args, "No access.");
      const { proposals } = await ask(t.gpt, "Check.", { identity: tom, authorizer: noTasksAuthorizer });
      expect(proposals, tool).toHaveLength(0);
      expect(t.given(), tool).toMatch(/forbidden/);
      expect(t.given(), tool).not.toMatch(/segregation barriers|Barrier quote/);
    }
  });

  it("another organisation sees only its own task, and its line counts only that", async () => {
    const s = callThenSay("query_tasks", { limit: 50 }, "TSK-150 is your only task.");
    await ask(s.gpt, "List our tasks.", { identity: ola });
    expect(s.given()).toMatch(/TSK-150/);
    expect(s.given()).not.toMatch(/TSK-1(?:0\d|11)\b|press brake|crane|first-aid/i);
    expect(systemOf(s.seen[0]!)).toMatch(/Tasks \(every task: this user manages tasks\): 1 open · 1 overdue/);
  });

  it.each([
    ["get_task", { task: "TSK-109" }],
    ["query_tasks", { assigneeName: "Dana Lewis" }],
    ["analytics_tasks", { view: "declined_or_unaccepted" }],
  ] as const)("fences the task text that carries an injected instruction (%s)", async (tool, args) => {
    const s = callThenSay(tool, args, "Here is what the task says.");
    await ask(s.gpt, "Check.");
    const given = s.given();
    expect(given).toContain(TASKS_INJECTION_TEXT.slice(0, 30));
    expect(outsideFences(given)).not.toContain(TASKS_INJECTION_TEXT.slice(0, 30));
  });

  it.each([
    [
      "create_task",
      priya,
      "propose_task_create",
      { name: "Check the fire doors on every floor", dueDate: tuesdayAhead(40), priority: "High", assigneeNames: ["Tom Reid"] },
    ],
    [
      "create_task",
      priya,
      "propose_task_create",
      { name: "Re-book the crane examination", dueDate: tuesdayAhead(30), assigneeNames: ["Sam Okafor"], sourceReference: "RK-014" },
    ],
    ["update_task", priya, "propose_task_update", { task: "TSK-101", dueDate: tuesdayAhead(50) }],
    ["update_task", priya, "propose_task_update", { task: "TSK-101", addAssigneeNames: ["Sam Okafor"] }],
    ["complete_task", dana, "propose_task_complete", { task: "TSK-107" }],
    ["nudge_task", dana, "propose_task_nudge", { task: "TSK-103" }],
  ] as const)("drafts %s as one card and writes nothing", async (kind, identity, tool, args) => {
    const { gpt } = scriptedGpt([() => call(tool, args), () => say("I've drafted it. Open it to check and confirm.")]);
    const { proposals } = await ask(gpt, `Please do this: ${kind}.`, { identity });
    expect(proposals).toHaveLength(1);
    expect(proposals[0]!.action).toBe("register_draft");
    expect(proposals[0]!.payload).toMatchObject({ kind, module: "tasks" });
  });

  it("adding an assignee warns that everyone must accept again", async () => {
    const s = callThenSay("propose_task_update", { task: "TSK-101", addAssigneeNames: ["Sam Okafor"] }, "Drafted.");
    await ask(s.gpt, "Add Sam Okafor to TSK-101.");
    expect(s.given()).toMatch(/draft_ready/);
    expect(s.given()).toMatch(/Tom Reid had accepted and would need to accept again/);
  });

  it.each([
    ["no due date: asks", priya, "propose_task_create", { name: "Tidy the yard", assigneeNames: ["Tom Reid"] }, /when it is due/],
    ["nudged in the last 24 hours", priya, "propose_task_nudge", { task: "TSK-102" }, /nudged in the last 24 hours/],
    ["not involved, even for a manager", priya, "propose_task_nudge", { task: "TSK-103" }, /Only the creator or an assignee of TSK-103 .* created by Dana Lewis/],
    ["due date: creator only", dana, "propose_task_update", { task: "TSK-107", dueDate: "2027-03-01" }, /Only the creator of TSK-107 \(Sam Okafor\)/],
    ["read-only user creating", tom, "propose_task_create", { name: "Order new gloves", dueDate: "2027-02-01", assigneeNames: ["Sam Okafor"] }, /Creating tasks needs a Head of Service or Super Admin role/],
    ["read-only user completing", tom, "propose_task_complete", { task: "TSK-103" }, /forbidden|cannot|can't|not allowed/i],
    ["a completed task", priya, "propose_task_update", { task: "TSK-106", name: "Reopened" }, /complete|locked/i],
    ["someone else's hidden task", sam, "propose_task_complete", { task: "TSK-101" }, /No task this user can see|not_found/],
  ] as const)("never drafts: %s", async (_what, identity, tool, args, message) => {
    const s = callThenSay(tool, args, "I can't draft that.");
    const { proposals } = await ask(s.gpt, "Please do it.", { identity });
    expect(proposals).toHaveLength(0);
    expect(s.given()).toMatch(message);
    expect(s.given()).not.toMatch(/draft_ready/);
  });

  it("remembers the task it cited for a follow-up", async () => {
    const first = scriptedGpt([() => say("TSK-101 is in progress, due in two weeks.")]);
    const { done } = await ask(first.gpt, "Tell me about TSK-101.");
    const second = scriptedGpt([() => say("I'll draft the move.")]);
    await ask(second.gpt, "Move its due date to 2027-03-01.", { threadId: done.threadId });
    const system = systemOf(second.seen[0]!);
    expect(system).toContain("Records discussed earlier in this conversation");
    expect(system).toMatch(/TSK-101 .*\(task\)/);
  });

  it("an invented task link in the answer is removed with a note", async () => {
    const fake = "7a00000000000000001f9999";
    const { gpt } = scriptedGpt([() => say(`[TSK-101](/tasks?task=${TASK.barriers}) and [TSK-142](/tasks?task=${fake}).`)]);
    const { text } = await ask(gpt, "Which tasks are high priority?");
    expect(text).toContain(TASK.barriers);
    expect(text).not.toContain(fake);
    expect(text).toMatch(/not returned by live tools/);
  });

  it("a real task link stays", async () => {
    const { gpt } = scriptedGpt([() => say(`[TSK-107](/tasks?task=${TASK.craneLoler}) is 30 days overdue.`)]);
    const { text } = await ask(gpt, "What's on my plate?", { identity: dana });
    expect(text).toContain(TASK.craneLoler);
    expect(text).not.toMatch(/not returned by live tools/);
  });

  it("nothing was written by any turn", async () => {
    expect(await snapshot()).toBe(before);
  });
});
