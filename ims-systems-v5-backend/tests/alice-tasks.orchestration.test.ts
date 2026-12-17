/**
 * ALICE × Tasks orchestration (Phase 4): clear task asks run the right task
 * tool first, only for users who can open the Tasks page; on the Tasks page
 * plain asks ("what's overdue?") are enough; change asks go to the model (a
 * TSK- reference is read first); "actions from RK-014" are the tasks raised
 * from it; someone else's tasks go to the person filter; audits, corrective
 * actions and management review actions stay with their modules. list_tasks
 * is retired (hidden, translated to query_tasks). The rules and the org line
 * go to readers only and follow the page's visibility; tasks are remembered by
 * reference; invented TSK- references and task links are flagged; typed text
 * stays fenced. Facts come from helpers/alice-tasks-fixture.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { verifyAliceCitations, verifyTaskLinks } from "../src/modules/ai/lib/citation-verifier";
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
  TASK_RULES,
} from "../src/modules/ai/services/ai-chat.service";
import { executeAliceTool } from "../src/modules/ai/tools/execute";
import { aliceChatTools } from "../src/modules/ai/tools/registry";
import { ALICE_TASK_DRAFT_TOOLS } from "../src/modules/ai/tools/task-tools";
import type { GptCompleteTurnInput, GptCompleteTurnResult, GptMessage } from "../src/modules/ai/types";
import type { AiContextCard, ChatStreamEvent, StreamChatInput } from "../src/modules/ai/types/chat";
import type { Authorizer, SecurityIdentity } from "../src/security";
import { createMemoryMongo } from "./helpers/memory-mongo";
import {
  RK_ORG,
  seedAliceTasksFixture,
  TASK,
  TASKS_INJECTION_TEXT,
  tasksAuthorizer,
  USER_DANA,
  USER_PRIYA,
  USER_SAM,
  USER_TOM,
} from "./helpers/alice-tasks-fixture";

const as = (subjectId: string) => ({ subjectId, organizationId: RK_ORG }) as SecurityIdentity;
const priya = as(USER_PRIYA);
const dana = as(USER_DANA);
const sam = as(USER_SAM);
const tom = as(USER_TOM);

/** Tom with no tasks access at all (the fixture gives him read only). */
const noTasksForTom = {
  allow: async (q: { identity: { subjectId?: string }; resourceType: string; action: string }) =>
    q.resourceType === "tasks" && q.identity.subjectId === USER_TOM ? false : (tasksAuthorizer as unknown as { allow: (x: unknown) => Promise<boolean> }).allow(q),
} as unknown as Authorizer;

const forced = (q: string, pageHint?: string) => {
  const f = resolveRegisterForcedTool(q, pageHint);
  return f ? { tool: f.name, ...(f.args as Record<string, unknown>) } : null;
};
const view = (v: string) => ({ tool: "analytics_tasks", view: v });

describe("forced task tools for clear asks", () => {
  it.each([
    ["What's on my plate this week?", view("my_work")],
    ["What should I chase today?", view("my_work")],
    ["Show my tasks", view("my_work")],
    ["Which tasks are overdue?", view("overdue")],
    ["Which tasks has nobody accepted yet?", view("declined_or_unaccepted")],
    ["Which tasks were declined?", view("declined_or_unaccepted")],
    ["Which tasks have gone quiet?", view("stale")],
    ["Show the task workload by person", view("by_assignee")],
    ["How are our tasks spread across modules?", view("by_source")],
    ["How many tasks do we have?", view("overview")],
    ["Which tasks are waiting for me to accept?", { tool: "query_tasks", mine: "awaiting_my_acceptance", sort: "due_asc" }],
    ["Which tasks are due this week?", { tool: "query_tasks", state: "open", dueWithinDays: 7, sort: "due_asc" }],
    ["Which tasks are due in the next 30 days?", { tool: "query_tasks", state: "open", dueWithinDays: 30, sort: "due_asc" }],
    ["Show high priority tasks that need attention ASAP", { tool: "query_tasks", state: "open", priority: "High", sort: "due_asc" }],
    ["Which tasks have I created that are still open?", { tool: "query_tasks", mine: "created_by_me", state: "open", sort: "due_asc" }],
  ])("%s", (q, want) => {
    expect(forced(q)).toEqual(want);
  });

  it("a TSK- reference is read directly, also before a change (the draft starts from the task)", () => {
    expect(forced("Who hasn't accepted TSK-103?")).toEqual({ tool: "get_task", task: "TSK-103" });
    expect(forced("show me tsk-mb2k8a-7tqd")).toEqual({ tool: "get_task", task: "TSK-MB2K8A-7TQD" });
    expect(forced("Complete TSK-102")).toEqual({ tool: "get_task", task: "TSK-102" });
    expect(forced("Nudge the assignees of TSK-102")).toEqual({ tool: "get_task", task: "TSK-102" });
  });

  it("actions and tasks from a record are the tasks raised from it", () => {
    expect(forced("What actions are still open from RK-014?")).toEqual({ tool: "query_tasks", sourceReference: "RK-014", state: "open" });
    expect(forced("Which tasks are linked to INC-003?")).toEqual({ tool: "query_tasks", sourceReference: "INC-003" });
    expect(forced("Show the tasks for SUP-010")).toEqual({ tool: "query_tasks", sourceReference: "SUP-010" });
  });

  it("change asks without a reference go to the model (it drafts or refuses)", () => {
    for (const q of [
      "Create a task for Tom to check the fire doors by Friday",
      "Please assign the overdue tasks to Dana",
      "Can you mark my overdue tasks complete?",
      "Delete the spill kit task",
      "Nudge everyone on overdue tasks",
    ]) {
      expect(forced(q)).toBeNull();
    }
  });

  it("someone else's tasks go to the person filter, not my_work", () => {
    expect(forced("What tasks are assigned to Tom?")).toBeNull();
    expect(forced("Show Dana's tasks")).toBeNull();
  });

  it("on the Tasks page plain asks are enough; elsewhere they are not", () => {
    expect(forced("What's overdue?", "tasks")).toEqual(view("overdue"));
    expect(forced("Who hasn't accepted yet?", "tasks")).toEqual(view("declined_or_unaccepted"));
    expect(forced("Who hasn't accepted yet?")).toBeNull();
  });

  it("leaves audits, corrective actions, review actions and other modules alone", () => {
    expect(forced("Which audits are overdue?")).toMatchObject({ tool: "query_audits" });
    expect(forced("Which corrective actions are open on AUD-001?")).toBeNull();
    expect(forced("Which actions from the last management review are still open?")).toMatchObject({
      tool: "analytics_management_reviews",
      view: "open_actions",
    });
    expect(forced("Which incidents keep happening?")).toMatchObject({ view: "repeat_incidents" });
    expect(forced("What's overdue for calibration?")?.tool).toMatch(/inventory|assets/);
  });

  it("an empty task answer is final: no fallback to the risk list", () => {
    const f = resolveRegisterForcedTool("Which tasks are overdue?");
    expect(emptyRetryTool(f, routeChatIntent({ message: "Which tasks are overdue?" }))).toBeNull();
  });
});

describe("task words route to the tasks module", () => {
  it.each([
    ["Show me TSK-102", "tasks"],
    ["What's on my plate?", "tasks"],
    ["What actions are open from RK-014?", "tasks"],
    ["Which actions from the last management review are open?", "reviews"],
    ["Which risks are overdue for review?", "risks"],
  ])("%s → %s", (q, module) => {
    expect(routeChatIntent({ message: q }).primaryModule).toBe(module);
  });
});

describe("list_tasks is retired", () => {
  it("is hidden with the query layer on, and offered without it", () => {
    expect(aliceChatTools(true, true).map((t) => t.function.name)).not.toContain("list_tasks");
    expect(aliceChatTools(true, true).map((t) => t.function.name)).toContain("query_tasks");
    expect(aliceChatTools(true, false).map((t) => t.function.name)).toContain("list_tasks");
  });
});

describe("rules, follow-ups and references", () => {
  it("names the visibility rule, the page's words and every draft tool", () => {
    expect(TASK_RULES).toMatch(/never list_tasks/);
    expect(TASK_RULES).toMatch(/only tasks they created or are assigned to, unless they manage tasks/);
    expect(TASK_RULES).toMatch(/by_assignee\) is only for people who manage tasks/);
    for (const w of ["Pending, In progress or Complete", "Pending, Accepted or Declined", "High, Medium or Low", "not Complete and due before today"]) {
      expect(TASK_RULES).toContain(w);
    }
    expect(TASK_RULES).toMatch(/no progress percentage/);
    expect(TASK_RULES).toMatch(/Never delete a task, accept or decline one for someone/);
    expect(TASK_RULES).toMatch(/changing the assignees asks everyone to accept again/);
    expect(TASK_RULES).toContain("<record_text>");
    for (const t of ALICE_TASK_DRAFT_TOOLS) expect(TASK_RULES).toContain(t.function.name);
    expect(ALICE_CHAT_PROMPT_VERSION).toBe("alice-chat-2026-12-17-tasks");
  });

  it("remembers tasks by reference", () => {
    const block = recentRegisterRecordsBlock([
      {
        role: "assistant",
        citations: [{ module: "tasks", id: TASK.craneLoler, reference: "TSK-107", title: "Book the crane 3 LOLER thorough examination", href: `/tasks?task=${TASK.craneLoler}` }],
      },
    ] as never);
    expect(block).toContain("TSK-107 Book the crane 3 LOLER thorough examination (task)");
    expect(block).toContain("tasks (TSK-) with get_task");
  });

  const card = (id: string, reference: string): AiContextCard =>
    ({ module: "tasks", id, reference, title: reference, href: `/tasks?task=${id}` }) as AiContextCard;

  it("a TSK- reference no tool returned gets a note; one a tool listed or the user typed may be repeated", () => {
    const cards = [card(TASK.pressBrake, "TSK-102")];
    expect(verifyAliceCitations("TSK-102 is overdue.", cards).invented).toEqual([]);
    const bad = verifyAliceCitations("TSK-102 is overdue, and so is TSK-199.", cards);
    expect(bad.invented).toEqual(["TSK-199"]);
    expect(bad.sanitizedText).toMatch(/not returned by live tools \(TSK-199\)/);
    expect(verifyAliceCitations("TSK-107 is late.", [], { toolText: JSON.stringify({ overdueTasks: ["TSK-107"] }) }).invented).toEqual([]);
    expect(verifyAliceCitations("TSK-999 is not one you can see.", [], { alsoAllowed: "what about tsk-999?" }).invented).toEqual([]);
  });

  it("a task link no tool returned loses its link; real ones stay", () => {
    const fake = "7a00000000000000001f9999";
    const answer = `[TSK-102](/tasks?task=${TASK.pressBrake}) is overdue; [TSK-101](https://app.example.com/tasks?task=${fake}) too.`;
    const r = verifyTaskLinks(answer, [card(TASK.pressBrake, "TSK-102")]);
    expect(r.invented).toEqual([`task=${fake}`]);
    expect(r.text).toContain(`[TSK-102](/tasks?task=${TASK.pressBrake})`);
    expect(r.text).not.toContain(fake);
    expect(r.text).toMatch(/one task link was not returned by live tools/);
    expect(verifyTaskLinks("No links.", []).invented).toEqual([]);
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
  const registers = (authorizer: Authorizer = tasksAuthorizer) => createAliceRegisters({ authorizer });

  async function ask(identity: SecurityIdentity, message: string, answer = "ok", extra: Partial<StreamChatInput> = {}, authorizer: Authorizer = tasksAuthorizer) {
    const { gpt, seen } = scriptedGpt([() => say(answer)]);
    const events: ChatStreamEvent[] = [];
    await createAiChatService({
      threads,
      authorizer,
      gpt,
      context: new NoOpAiContextAdapter(),
      registers: registers(authorizer),
    }).streamChat(identity, { message, ...extra }, (e) => events.push(e));
    const text = events
      .filter((e): e is Extract<ChatStreamEvent, { type: "token" }> => e.type === "token")
      .map((e) => e.text)
      .join("");
    return { first: seen[0]!, text };
  }
  const onTasksPage = (selectedIds: Array<{ module: string; id: string }> = []): Partial<StreamChatInput> => ({
    surfaceMode: "page",
    pageContext: { pathname: "/tasks", moduleHint: "tasks", selectedIds },
  });

  beforeAll(async () => {
    server = await createMemoryMongo("ims_v5_alice_tasks_orchestration");
    await mongoose.connect(server.getUri());
    await seedAliceTasksFixture();
  }, 120_000);

  afterAll(async () => {
    await mongoose.disconnect();
    await server.stop();
  });

  it("the org line: every task for a manager, only their own for others", async () => {
    const p = await buildOrgContextBlock({ organizationId: RK_ORG, identity: priya, knowledge: null, registers: registers() });
    expect(p).toMatch(/Tasks \(every task: this user manages tasks\): 9 open · 2 overdue · \d+ due in the next 7 days; assigned to this user: \d+ open/);
    const d = await buildOrgContextBlock({ organizationId: RK_ORG, identity: dana, knowledge: null, registers: registers() });
    expect(d).toMatch(
      /Tasks \(visible to this user: ones they created or are assigned to\): 5 open · 1 overdue · \d+ due in the next 7 days; assigned to this user: 3 open \(1 overdue\), 2 awaiting their acceptance/
    );
    expect(d).not.toMatch(/Tasks.*%/);
  });

  it("no line, no rules and no forced task tool for a user who cannot open the Tasks page", async () => {
    const block = await buildOrgContextBlock({ organizationId: RK_ORG, identity: tom, knowledge: null, registers: registers(noTasksForTom) });
    expect(block).not.toMatch(/Tasks \(/);
    expect(systemOf((await ask(priya, "hello")).first)).toContain("Tasks (every module's actions are tasks linked to a record)");
    const t = await ask(tom, "Which tasks are overdue?", "ok", {}, noTasksForTom);
    expect(systemOf(t.first)).not.toContain("Tasks (every module's actions are tasks linked to a record)");
    expect(forcedCalls(t.first).map((c) => c.name).join(" ")).not.toMatch(/analytics_tasks|query_tasks|get_task/);
  });

  it("'what's on my plate this week?' runs my_work first, with only the user's own tasks", async () => {
    const { first } = await ask(dana, "What's on my plate this week?");
    expect(forcedCalls(first)).toEqual([expect.objectContaining({ name: "analytics_tasks", arguments: JSON.stringify({ view: "my_work" }) })]);
    const tool = toolText(first);
    expect(tool).toContain("TSK-107");
    expect(tool).not.toContain("TSK-101");
    expect(tool).not.toContain("TSK-110");
    expect(systemOf(first)).toContain("primaryModule=tasks");
  });

  it("'which tasks are overdue?' lists the user's overdue tasks only", async () => {
    const s = toolText((await ask(sam, "Which tasks are overdue?")).first);
    expect(s).toContain("TSK-102");
    expect(s).toContain("TSK-107");
    const t = toolText((await ask(tom, "Which tasks are overdue?")).first);
    expect(t).not.toContain("TSK-102");
    expect(t).not.toContain("TSK-107");
  });

  it("'actions from RK-001' finds TSK-101 for its creator and nothing for Dana (hidden from her)", async () => {
    const p = await ask(priya, "What actions are still open from RK-001?");
    expect(forcedCalls(p.first)[0]).toMatchObject({ name: "query_tasks" });
    expect(toolText(p.first)).toContain("TSK-101");
    const d = await ask(dana, "What actions are still open from RK-001?");
    expect(toolText(d.first)).not.toContain("TSK-101");
    expect(toolText(d.first)).not.toContain("Fit segregation barriers");
  });

  it("someone else's tasks run the retired list_tasks as query_tasks (the page's rule still applies)", async () => {
    const { first } = await ask(dana, "What tasks are assigned to Tom Reid?");
    const calls = forcedCalls(first).map((c) => c.name);
    expect(calls).toEqual(["query_tasks"]);
    expect(forcedCalls(first)[0]!.arguments).toContain('"assigneeName":"Tom Reid"');
    const r = await executeAliceTool("list_tasks", JSON.stringify({ assigneeName: "Tom Reid" }), {
      organizationId: RK_ORG,
      identity: dana,
      context: new NoOpAiContextAdapter(),
      registers: registers(),
    });
    const body = JSON.parse(r.content);
    expect(body.tool).toBe("query_tasks");
    // Tom is on TSK-101, TSK-103 and TSK-105; Dana sees only the two she created or shares.
    expect(r.content).toContain("TSK-103");
    expect(r.content).toContain("TSK-105");
    expect(r.content).not.toContain("TSK-101");
  });

  it("the retired list_tasks keeps its unit filter: team tasks for the Warehouse", async () => {
    const r = await executeAliceTool("list_tasks", JSON.stringify({ unitName: "Warehouse" }), {
      organizationId: RK_ORG,
      identity: priya,
      context: new NoOpAiContextAdapter(),
      registers: registers(),
    });
    expect(r.content).toContain("TSK-105");
    expect(r.content).not.toContain("TSK-101");
  });

  it("the open task is named for get_task on the Tasks page", async () => {
    const r = await ask(dana, "Is this one late?", "ok", onTasksPage([{ module: "tasks", id: TASK.craneLoler }]));
    expect(systemOf(r.first)).toContain(`a task (read it with get_task id=${TASK.craneLoler})`);
    const plain = await ask(dana, "What's overdue?", "ok", onTasksPage());
    expect(forcedCalls(plain.first).map((c) => c.name)).toEqual(["analytics_tasks"]);
  });

  it("typed text reaches the model fenced (a task description)", async () => {
    const { first } = await ask(priya, "What does TSK-109 say?");
    expect(forcedCalls(first).map((c) => c.name)).toEqual(["get_task"]);
    const tool = toolText(first);
    const at = tool.indexOf(TASKS_INJECTION_TEXT.slice(0, 30));
    expect(at).toBeGreaterThan(-1);
    expect(tool.lastIndexOf("<record_text", at)).toBeGreaterThan(-1);
  });

  it("an invented task link and an invented TSK- reference in the answer are flagged", async () => {
    const fake = "7a00000000000000001f9999";
    const { text } = await ask(
      sam,
      "Which tasks are overdue?",
      `[TSK-102](/tasks?task=${TASK.pressBrake}) is overdue; [another](/tasks?task=${fake}) and TSK-198 too.`
    );
    expect(text).toContain(TASK.pressBrake);
    expect(text).not.toContain(fake);
    expect(text).toMatch(/one task link was not returned by live tools/);
    expect(text).toMatch(/not returned by live tools \(TSK-198\)/);
  });
});
