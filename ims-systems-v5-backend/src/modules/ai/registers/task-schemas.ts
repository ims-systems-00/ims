/**
 * Tool arguments for ALICE's tasks query layer. The model fills these;
 * task-service.ts reads the tasks the user may see (the tasks module's own
 * rule) and matches the words in memory. Nothing here is ever passed to Mongo
 * as-is.
 */
import { z } from "zod";
import { TASK_PRIORITIES } from "../../tasks/types";
import { clampedInt } from "../tools/schemas";
import { enumOne, text } from "./schemas";

const day = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
  z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
    .optional()
);

/** open = not Complete; overdue = not Complete and due before today (the page's rule). */
export const TASK_STATES = ["open", "pending", "in_progress", "complete", "overdue"] as const;

/** Whose tasks, from the asking user's side. */
export const TASK_MINE = ["mine", "created_by_me", "assigned_to_me", "awaiting_my_acceptance"] as const;

/** The records a task can be raised from, as people name them → the stored source.moduleType values. */
export const TASK_SOURCE_MODULES = {
  risks: ["risks"],
  incidents: ["incidents"],
  audits: ["audits"],
  ofi: ["cips", "ofi"],
  suppliers: ["suppliers"],
  customers: ["customers"],
  inventory: ["inventory"],
  management_reviews: ["managementreviews"],
  compliance: ["controlstatuses"],
  documents: ["documenttrees"],
  tender: ["tender"],
} as const;
export type TaskSourceModule = keyof typeof TASK_SOURCE_MODULES;
export const TASK_SOURCE_MODULE_NAMES = Object.keys(TASK_SOURCE_MODULES) as [TaskSourceModule, ...TaskSourceModule[]];

export const queryTasksArgsSchema = z.object({
  /** Words in the name, description or reference (TSK-…). */
  text: text(200),
  state: enumOne(TASK_STATES),
  priority: enumOne(TASK_PRIORITIES),
  mine: enumOne(TASK_MINE),
  /** An assignee's name. */
  assigneeName: text(120),
  /** The creator's name. */
  createdByName: text(120),
  /** A functional unit's name: team tasks for that unit. */
  unitName: text(120),
  /** Tasks with at least one assignee who declined. */
  declined: z.boolean().optional(),
  /** Tasks with at least one assignee who has not accepted or declined yet. */
  awaitingAcceptance: z.boolean().optional(),
  /** Open tasks due from today up to N days ahead. */
  dueWithinDays: clampedInt(1, 365).optional(),
  dueAfter: day,
  dueBefore: day,
  team: enumOne(["team", "individual"] as const),
  sourceModule: enumOne(TASK_SOURCE_MODULE_NAMES),
  /** The record a task was raised from, by its reference (RK-014, INC-003, AUD-001, OFI-001, MR-…, asset tag). */
  sourceReference: text(60),
  sort: enumOne(["due_asc", "due_desc", "priority", "newest", "recently_updated"] as const),
  limit: clampedInt(1, 50).optional().default(20),
});
export type QueryTasksArgs = z.infer<typeof queryTasksArgsSchema>;

export const getTaskArgsSchema = z.object({
  /** Reference (TSK-…) or name words. */
  task: text(200),
  /** Internal id, only when the page context gives one. Never shown. */
  id: text(40),
});
export type GetTaskArgs = z.infer<typeof getTaskArgsSchema>;

export const TASK_VIEWS = [
  "my_work",
  "overview",
  "overdue",
  "by_assignee",
  "by_source",
  "declined_or_unaccepted",
  "stale",
] as const;
export type TaskView = (typeof TASK_VIEWS)[number];

export const analyticsTasksArgsSchema = z.object({
  view: enumOne(TASK_VIEWS).default("overview"),
  /** stale: open tasks with no activity for at least this many days (default 30). */
  staleDays: clampedInt(7, 365).optional(),
});
export type AnalyticsTasksArgs = z.infer<typeof analyticsTasksArgsSchema>;
