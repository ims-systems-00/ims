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
