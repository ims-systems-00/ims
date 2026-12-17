/**
 * ALICE read tools over tasks.
 *
 * Same contract as review-tools.ts: the model fills typed arguments;
 * registers/task-service.ts checks tasks read, applies the organisation,
 * `deletedAt: null` and the tasks module's own visibility rule (a task
 * manager sees every task; anyone else only tasks they created or are
 * assigned to), and words every figure as the tasks page does. Nothing here
 * writes.
 */
import type { SecurityIdentity } from "../../../security";
import { TASK_PRIORITIES } from "../../tasks/types";
import type { AliceRegisters, RegisterResult } from "../registers/service";
import { TASK_MINE, TASK_SOURCE_MODULE_NAMES, TASK_STATES, TASK_VIEWS } from "../registers/task-schemas";
import { createTaskProposals, type TaskProposals } from "../registers/task-proposals";
import { createAliceTasks, type AliceTasks } from "../registers/task-service";
import type { GptToolDefinition } from "../types";

export const TASK_QUERY_TOOL_NAMES = new Set(["query_tasks", "get_task", "analytics_tasks"]);

const VISIBILITY =
  "Only tasks the user may see are returned: everyone sees tasks they created or are assigned to; only people who " +
  "manage tasks (Super Admin) see everyone's.";
const day = (description: string) => ({ type: "string", description: `${description} (YYYY-MM-DD)` });

export const ALICE_TASK_TOOLS: GptToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "query_tasks",
      description:
        "Find, list or count tasks. Use for 'my tasks', 'what's overdue', 'tasks due this week', 'tasks assigned to " +
        "Dana', 'tasks I created that were declined', 'tasks waiting for my acceptance', 'high priority tasks', 'tasks " +
        "from RK-014' or 'tasks raised from audits'. Each task comes with its reference, status, overdue flag, priority, " +
        `due date, assignees with their acceptance, creator, team and the record it was raised from. ${VISIBILITY}`,
      parameters: {
        type: "object",
        properties: {
          text: { type: "string", description: "Words in the name or description, or the reference (TSK-…)." },
          state: { type: "string", enum: [...TASK_STATES], description: "open = not Complete; overdue = open and due before today." },
          priority: { type: "string", enum: [...TASK_PRIORITIES] },
          mine: { type: "string", enum: [...TASK_MINE], description: "From the asking user's side. mine = created by or assigned to them." },
          assigneeName: { type: "string", description: "An assignee's name." },
          createdByName: { type: "string", description: "The creator's name." },
          unitName: { type: "string", description: "A functional unit: team tasks for that unit." },
          declined: { type: "boolean", description: "true: tasks an assignee declined." },
          awaitingAcceptance: { type: "boolean", description: "true: open tasks with an assignee who has not accepted or declined yet." },
          dueWithinDays: { type: "integer", minimum: 1, maximum: 365, description: "Open tasks due from today up to N days ahead (this week = 7)." },
          dueAfter: day("Due on or after"),
          dueBefore: day("Due on or before"),
          team: { type: "string", enum: ["team", "individual"] },
          sourceModule: { type: "string", enum: [...TASK_SOURCE_MODULE_NAMES], description: "The kind of record the tasks were raised from." },
          sourceReference: { type: "string", description: "The record they were raised from: RK-…, INC-…, AUD-…, OFI-…, MR-…, an asset tag." },
          sort: { type: "string", enum: ["due_asc", "due_desc", "priority", "newest", "recently_updated"], description: "Default: due_asc." },
          limit: { type: "integer", minimum: 1, maximum: 50, description: "Rows to return (default 20)." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_task",
      description:
        "One task in full: description, status, priority, due date, assignees with their acceptance, creator, team, " +
        "the record it was raised from, file names, recent activity, whether a nudge was sent recently, and the " +
        `user's own part in it (creator, assignee, manager). Name it by TSK- reference or name words. ${VISIBILITY}`,
      parameters: {
        type: "object",
        properties: {
          task: { type: "string", description: "Reference (TSK-…) or name words." },
          id: { type: "string", description: "Internal id, only when the page context gives one. Never show it." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "analytics_tasks",
      description:
        "Ready-made views of tasks, worded as the tasks page shows them. my_work: 'what should I work on' (assigned to " +
        "me: overdue, due in 7 days; waiting for my acceptance; tasks I created that are overdue or declined). " +
        "overview: counts (open, Pending, In progress, Complete, overdue, due in 7 days, team vs individual, declined, " +
        "awaiting acceptance, open by priority) and the overdue list. overdue: every overdue task, oldest first, with " +
        "days overdue. by_assignee: open and overdue work per person (only for people who manage tasks). by_source: " +
        "tasks grouped by the kind of record they came from, with the records that have most open tasks. " +
        "declined_or_unaccepted: tasks an assignee declined and tasks still waiting for acceptance. stale: open tasks " +
        `with no activity for staleDays (default 30). No percentages or scores. ${VISIBILITY}`,
      parameters: {
        type: "object",
        properties: {
          view: { type: "string", enum: [...TASK_VIEWS] },
          staleDays: { type: "integer", minimum: 7, maximum: 365, description: "stale: days without activity (default 30)." },
        },
        required: ["view"],
      },
    },
  },
];

const cache = new WeakMap<AliceRegisters, AliceTasks>();

/** The task layer shares the registers' authorizer, scope port and clock. */
export function tasksFor(registers: AliceRegisters): AliceTasks {
  let tasks = cache.get(registers);
  if (!tasks) {
    tasks = createAliceTasks({ registers });
    cache.set(registers, tasks);
  }
  return tasks;
}

export async function runTaskQuery(
  name: string,
  args: unknown,
  ctx: { identity: SecurityIdentity; organizationId: string; registers: AliceRegisters }
): Promise<RegisterResult> {
  const tasks = tasksFor(ctx.registers);
  switch (name) {
    case "query_tasks":
      return tasks.queryTasks(ctx.identity, ctx.organizationId, args);
    case "get_task":
      return tasks.getTask(ctx.identity, ctx.organizationId, args);
    default:
      return tasks.analytics(ctx.identity, ctx.organizationId, args);
  }
}

// ── Drafts ─────────────────────────────────────────────────────────────────

export const TASK_PROPOSAL_TOOLS = new Map<string, keyof TaskProposals>([
  ["propose_task_create", "createTask"],
  ["propose_task_update", "updateTask"],
  ["propose_task_complete", "completeTask"],
  ["propose_task_nudge", "nudgeTask"],
]);

const taskDraftNote =
  "Drafts only: nothing is saved or sent. The user checks the draft on the Tasks page and confirms it. Use the user's " +
  "own words: never choose a task name, due date or assignee for them; ask instead. ALICE never deletes a task, never " +
  "accepts or declines one for anyone, never adds or removes files and never reopens a completed task: the user does " +
  "those on the page. Never claim the change was made.";

const ts = (description: string) => ({ type: "string", description });
const taskWhy = ts("One line on why, shown on the draft.");
const taskKeyProps = {
  task: ts("The task: its TSK- reference or name words."),
  id: ts("Internal id, only when the page context gives one. Never show it."),
};
const nameList = (description: string) => ({ type: "array", items: { type: "string" }, description });
const taskDraft = (name: string, description: string, properties: Record<string, unknown>, required: string[] = []): GptToolDefinition => ({
  type: "function",
  function: { name, description: `${description} ${taskDraftNote}`, parameters: { type: "object", properties, ...(required.length ? { required } : {}) } },
});

/**
 * Draft tools: each returns a register_draft that the chat card opens on the
 * Tasks page (create sheet, edit form, or the Complete / Nudge button).
 */
export const ALICE_TASK_DRAFT_TOOLS: GptToolDefinition[] = [
  taskDraft(
    "propose_task_create",
    "Draft a new task: name and due date from the user (always ask for the due date: without one the app makes it due " +
      "today), priority, and either named assignees or a team (every member of one business unit), optionally linked " +
      "to the record it is raised from (RK-…, INC-…, AUD-…, OFI-…, MR-…, an asset tag).",
    {
      name: ts("What the task is, in the user's words."),
      description: ts("More detail, if the user gave it."),
      dueDate: day("Due date"),
      priority: { type: "string", enum: [...TASK_PRIORITIES] },
      assigneeNames: nameList("Who it is for."),
      teamUnitName: ts("Instead of assignees: a business unit, for a team task."),
      sourceReference: ts("The record it is raised from, by reference."),
      reason: taskWhy,
    }
  ),
  taskDraft(
    "propose_task_update",
    "Draft a change to one open task the user created or is assigned to: name or description (creator or assignee); " +
      "due date, priority, assignees or team (creator only). Changing the assignees resets everyone's acceptance.",
    {
      ...taskKeyProps,
      name: ts("New name."),
      description: ts("New description."),
      dueDate: day("New due date"),
      priority: { type: "string", enum: [...TASK_PRIORITIES] },
      assigneeNames: nameList("Replace the assignees with exactly these people."),
      addAssigneeNames: nameList("People to add."),
      removeAssigneeNames: nameList("People to take off."),
      teamUnitName: ts("Make it a team task for this business unit."),
      reason: taskWhy,
    }
  ),
  taskDraft(
    "propose_task_complete",
    "Draft marking one open task complete (the user must be its creator or an assignee). Completing locks the task and " +
      "notifies its creator.",
    { ...taskKeyProps, reason: taskWhy }
  ),
  taskDraft(
    "propose_task_nudge",
    "Draft a reminder (nudge) to the assignees of one open task the user created or is assigned to. Declined assignees " +
      "are not nudged; one nudge per 24 hours.",
    { ...taskKeyProps, reason: taskWhy }
  ),
];

export function runTaskProposal(
  name: string,
  args: unknown,
  ctx: { identity: SecurityIdentity; organizationId: string; registers: AliceRegisters }
) {
  const method = TASK_PROPOSAL_TOOLS.get(name)!;
  return createTaskProposals({ registers: ctx.registers })[method](ctx.identity, ctx.organizationId, args);
}
