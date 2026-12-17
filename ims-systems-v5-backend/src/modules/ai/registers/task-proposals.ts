/**
 * ALICE drafts for tasks. Nothing here writes.
 *
 * Same contract as review-proposals.ts: each draft is checked the way the real
 * save would be (the permission the task service checks, the module's own zod
 * body schemas, its service rules) and returned as a proposal. The page opens
 * its own form or confirm prefilled; the user saves it.
 *
 * Decisions (2026-12-17): ALICE drafts only these four:
 * - create a task (tasks create): name, description, due date, priority,
 *   assignees or a team (business unit), optionally the record it is raised
 *   from;
 * - edit a task (tasks update; the creator or an assignee; only the creator
 *   may change the due date, priority, assignees or team; completed tasks are
 *   locked);
 * - complete a task (tasks update; the creator or an assignee);
 * - nudge the assignees (tasks update; the creator or an assignee; 24 hour
 *   cooldown; declined assignees are not nudged).
 * She never deletes a task, never accepts or declines for anyone (a personal
 * response, one click on the page), never adds or removes files, and never
 * invents a name, due date or assignee: she asks.
 *
 * The task service's own rule for changes: only the creator or an assignee
 * may update, complete or nudge a task, even for a user who manages tasks
 * (`requireVisibleTask` without the manager exception). Reads go through
 * task-service.ts (permission, visibility, deletedAt), never the module
 * service.
 */
import { z } from "zod";
import type { SecurityIdentity } from "../../../security";
import { startOfUtcDay } from "../../../shared/schedule/schedule-state";
import { formatDay } from "../../live-compliance/lib/dates";
import { resolveTaskAccess } from "../../tasks/lib/visibility";
import { createTaskBodySchema, updateTaskBodySchema } from "../../tasks/schemas";
import { TASK_PRIORITIES } from "../../tasks/types";
import { isResult, person, schemaIssues, type DraftResult, type RegisterDraftChange } from "./proposals";
import { resolveRegisterScope } from "./scope";
import { allows, nameMaps, resolveName, type AliceRegisters } from "./service";
import { findSourceRecord, isOpen, isOverdue, loadTasksReadOnly, resolveTask, taskHref, type TaskLean } from "./task-service";
import { normalise } from "./training-compile";

// ── Arguments ──────────────────────────────────────────────────────────────

const opt = (max: number) =>
  z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), z.string().trim().max(max).optional());
const day = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
  z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").optional()
);
const names = z.array(z.string().trim().min(1).max(120)).max(30).optional();
const why = opt(300);
const taskKey = { task: opt(200), id: opt(40) };

export const proposeCreateTaskArgsSchema = z.object({
  name: opt(300),
  description: opt(4000),
  dueDate: day,
  priority: z.enum(TASK_PRIORITIES).optional(),
  assigneeNames: names,
  /** A team task: every member of this business unit is assigned. */
  teamUnitName: opt(120),
  /** The record it is raised from: RK-…, INC-…, AUD-…, OFI-…, MR-…, an asset tag. */
  sourceReference: opt(60),
  reason: why,
});

export const proposeUpdateTaskArgsSchema = z.object({
  ...taskKey,
  name: opt(300),
  description: opt(4000),
  dueDate: day,
  priority: z.enum(TASK_PRIORITIES).optional(),
  /** Replace the assignees with exactly these people (makes it an individual task). */
  assigneeNames: names,
  addAssigneeNames: names,
  removeAssigneeNames: names,
  /** Make it a team task for this business unit (its members become the assignees). */
  teamUnitName: opt(120),
  reason: why,
});

export const proposeTaskKeyArgsSchema = z.object({ ...taskKey, reason: why });

/** Things ALICE never drafts, if the model tries to pass them to a task draft tool. */
const NEVER_KEYS = [
  "delete",
  "deleted",
  "deletedAt",
  "remove",
  "accept",
  "decline",
  "acceptance",
  "attachments",
  "files",
  "status",
  "reopen",
];

const NEVER_MESSAGE =
  "ALICE does not do this. Deleting a task, accepting or declining it for someone, adding or removing files and " +
  "reopening a completed task are done by the user on the Tasks page (and a completed task cannot be reopened). Tell " +
  "the user which button to press; do not draft it.";

const UPDATE_DENIED =
  "Changing tasks needs a Head of Service or Super Admin role (the app checks tasks update for edit, complete and " +
  "nudge), so ALICE cannot draft this for you. Ask a Head of Service or the task's creator.";

// ── Helpers ────────────────────────────────────────────────────────────────

function ask(what: string[], context: string): DraftResult {
  return { status: "invalid", message: `${context} Ask the user for: ${what.join(", ")}. Do not make these up.` };
}

const iso = (d: Date | null | undefined) => (d instanceof Date && !Number.isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : null);
const dayText = (d: Date | string | null | undefined) => {
  const s = typeof d === "string" ? d : iso(d);
  return s ? formatDay(s) : "no date";
};

function taskRecord(t: TaskLean) {
  return { id: t.id, reference: t.reference, title: t.name.slice(0, 120), updatedAt: (t.updatedOn ?? t.createdOn)?.toISOString() ?? null, href: taskHref(t.id) };
}

/**
 * The app rebuilds the assignee list on any change to it: everyone on the new
 * list starts at Pending, including people who had already accepted.
 */
function acceptanceReset(t: TaskLean, next: string[] | null, names: { person: (id: unknown) => string | null }): string[] {
  const accepted = t.assignees.filter((a) => a.acceptance === "Accepted" && (next === null || next.includes(a.userId)));
  if (!accepted.length) return [];
  return [
    `The app resets every assignee to Pending acceptance when the list changes: ${accepted.map((a) => names.person(a.userId)).join(", ")} had accepted and would need to accept again${next === null ? " (if still in the unit)" : ""}. The task's status stays ${t.status}.`,
  ];
}

export type TaskProposals = ReturnType<typeof createTaskProposals>;

export function createTaskProposals(deps: { registers: AliceRegisters }) {
  const { registers } = deps;
  const authorizer = registers.authorizer;
  const now = () => registers.now?.() ?? new Date();
  const todayIso = () => iso(now())!;
  const scopeFor = (identity: SecurityIdentity, organizationId: string) =>
    resolveRegisterScope(registers.recordScope, identity, organizationId);

  function refuseNever(raw: unknown): DraftResult | null {
    if (raw && typeof raw === "object" && NEVER_KEYS.some((k) => k in (raw as object))) {
      return { status: "invalid", message: NEVER_MESSAGE };
    }
    return null;
  }

  async function can(identity: SecurityIdentity, action: "create" | "update"): Promise<DraftResult | null> {
    if (!(await allows(authorizer, identity, "tasks"))) return { status: "forbidden", message: "You do not have access to tasks." };
    if (!(await allows(authorizer, identity, "tasks", action))) {
      return {
        status: "forbidden",
        message:
          action === "create"
            ? "Creating tasks needs a Head of Service or Super Admin role, so ALICE cannot draft one for you."
            : UPDATE_DENIED,
      };
    }
    return null;
  }

  /**
   * Exactly one task the user may change: visible to them, and they are its
   * creator or an assignee (the service's rule for every change).
   */
  async function oneTask(
    identity: SecurityIdentity,
    organizationId: string,
    key: { task?: string; id?: string }
  ): Promise<{ task: TaskLean; all: TaskLean[]; creatorName: string } | DraftResult> {
    if (!key.task && !key.id) return ask(["which task (its TSK- reference or name)"], "No task named.");
    const access = await resolveTaskAccess(authorizer, identity);
    const { tasks } = await loadTasksReadOnly(organizationId, access);
    const found = resolveTask(tasks, key.task ?? "", key.id);
    if (!found) return { status: "not_found", message: `No task you can see matches "${key.task ?? key.id}".` };
    if ("clarify" in found) return { status: "clarify", message: `Which task do you mean: ${found.clarify.join("; ")}?`, detail: { options: found.clarify } };
    const t = found.task;
    const n = await nameMaps(organizationId, [t.createdBy], []);
    const creatorName = n.person(t.createdBy) ?? "its creator";
    const involved = t.createdBy === identity.subjectId || t.assignees.some((a) => a.userId === identity.subjectId);
    if (!involved) {
      return {
        status: "blocked",
        message: `Only the creator or an assignee of ${t.reference} can change, complete or nudge it, even for someone who manages tasks. It was created by ${creatorName}.`,
      };
    }
    return { task: t, all: tasks, creatorName };
  }

  const locked = (t: TaskLean): DraftResult => ({
    status: "blocked",
    message: `${t.reference} was completed${t.completedOn ? ` on ${dayText(t.completedOn)}` : ""} and is locked: it can no longer be changed or reopened.`,
  });

  async function people(organizationId: string, list: string[] | undefined, label: string): Promise<{ ids: string[]; names: string[] } | DraftResult> {
    const ids: string[] = [];
    const shown: string[] = [];
    for (const n of list ?? []) {
      const who = await person(organizationId, n, label);
      if (isResult(who)) return who;
      if (who.id && !ids.includes(who.id)) {
        ids.push(who.id);
        shown.push(who.name ?? n);
      }
    }
    return { ids, names: shown };
  }

  async function teamUnit(organizationId: string, name: string): Promise<{ id: string; name: string } | DraftResult> {
    const r = await resolveName(organizationId, "unit", "teamUnitName", name);
    if ("clarify" in r) return { status: "clarify", message: String(r.clarify.question), detail: r.clarify };
    if ("none" in r) return { status: "zero_results", message: r.none };
    const id = r.ids[0]!;
    const n = await nameMaps(organizationId, [], [id]);
    return { id, name: n.unit(id) };
  }

  // ── create ───────────────────────────────────────────────────────────────

  async function createTask(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    const never = refuseNever(raw);
    if (never) return never;
    const args = proposeCreateTaskArgsSchema.parse(raw ?? {});
    const denied = await can(identity, "create");
    if (denied) return denied;
    const missing = [
      ...(args.name ? [] : ["what the task is, in their words"]),
      // The app makes a missing due date today, so ALICE always asks.
      ...(args.dueDate ? [] : ["when it is due (without one the app makes it due today)"]),
    ];
    if (missing.length) return ask(missing, "To draft a task ALICE needs it from you.");
    if (args.teamUnitName && args.assigneeNames?.length) {
      return ask(["either named assignees or a team (a business unit), not both"], "A task is for named people or for a whole team.");
    }

    const who = await people(organizationId, args.assigneeNames, "assigneeNames");
    if (isResult(who)) return who;
    let unit: { id: string; name: string } | null = null;
    if (args.teamUnitName) {
      const u = await teamUnit(organizationId, args.teamUnitName);
      if (isResult(u)) return u;
      unit = u;
    }
    let source: Awaited<ReturnType<typeof findSourceRecord>> = null;
    if (args.sourceReference) {
      source = await findSourceRecord(authorizer, identity, organizationId, await scopeFor(identity, organizationId), args.sourceReference);
      if (!source) return { status: "not_found", message: `No record you can see has the reference "${args.sourceReference}".` };
      if ("clarify" in source) return { status: "clarify", message: `Which record do you mean: ${source.clarify.join("; ")}?`, detail: { options: source.clarify } };
    }

    const parsed = createTaskBodySchema.safeParse({
      name: args.name,
      ...(args.description ? { description: args.description } : {}),
      dueDate: args.dueDate,
      ...(args.priority ? { priority: args.priority } : {}),
      teamPriority: Boolean(unit),
      ...(unit ? { businessUnitId: unit.id } : {}),
      ...(who.ids.length ? { assigneeIds: who.ids } : {}),
      ...(source ? { source: { moduleType: source.found.moduleType, moduleId: source.found.moduleId } } : {}),
    });
    if (!parsed.success) return { status: "invalid", message: schemaIssues(parsed.error) };

    const access = await resolveTaskAccess(authorizer, identity);
    const { tasks } = await loadTasksReadOnly(organizationId, access);
    const same = tasks.filter((t) => isOpen(t) && normalise(t.name) === normalise(args.name!));
    const at = todayIso();
    const warnings = [
      ...(args.dueDate! < at ? ["The due date is in the past: the task will show as overdue at once."] : []),
      ...(unit
        ? [`A team task: the app assigns every member of ${unit.name} when it is saved (people who join the unit later are not added). Each gets a notification and must accept.`]
        : who.ids.length
          ? [`${who.names.join(", ")} will be notified when the task is saved, and each must accept it.`]
          : ["No assignee: the task is yours until someone is assigned (only you, as its creator, can assign it later)."]),
      "It gets a calendar entry on its due date.",
      ...(source ? [`It is linked to ${source.found.kind} ${source.found.reference} and appears under that record's linked tasks.`] : []),
      ...(args.priority ? [] : ["No priority given: the app sets Medium."]),
      ...(args.description ? [] : ["The task form needs a description: ALICE leaves it for you to write."]),
      ...(same.length ? [`An open task with the same name already exists: ${same.map((t) => t.reference).join(", ")}. Check this is not a duplicate.`] : []),
    ];
    const changes: RegisterDraftChange[] = [
      { field: "name", label: "Task", before: null, after: parsed.data.name },
      { field: "dueDate", label: "Due", before: null, after: dayText(args.dueDate) },
      { field: "priority", label: "Priority", before: null, after: parsed.data.priority ?? "Medium" },
      unit
        ? { field: "team", label: "Team", before: null, after: unit.name }
        : { field: "assignees", label: "Assignees", before: null, after: who.names.length ? who.names.join(", ") : "none" },
      ...(source ? [{ field: "source", label: "Raised from", before: null, after: `${source.found.reference}${source.found.title ? ` ${source.found.title}` : ""}` }] : []),
    ];
    return {
      status: "ok",
      draft: {
        kind: "create_task",
        module: "tasks",
        fields: { ...parsed.data, dueDate: args.dueDate },
        labels: {
          ...Object.fromEntries(who.ids.map((id, i) => [id, who.names[i]!])),
          ...(unit ? { [unit.id]: unit.name } : {}),
          ...(source ? { [source.found.moduleId]: `${source.found.kind} ${source.found.reference ?? ""}`.trim() } : {}),
        },
        changes,
        ...(args.reason ? { reason: args.reason } : {}),
        warnings,
      },
    };
  }

  // ── edit ─────────────────────────────────────────────────────────────────

  async function updateTask(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    const never = refuseNever(raw);
    if (never) return never;
    const args = proposeUpdateTaskArgsSchema.parse(raw ?? {});
    const denied = await can(identity, "update");
    if (denied) return denied;
    const found = await oneTask(identity, organizationId, args);
    if (isResult(found)) return found;
    const t = found.task;
    if (!isOpen(t)) return locked(t);

    const changesAssignment =
      args.dueDate !== undefined ||
      args.priority !== undefined ||
      Boolean(args.assigneeNames?.length || args.addAssigneeNames?.length || args.removeAssigneeNames?.length || args.teamUnitName);
    if (changesAssignment && t.createdBy !== identity.subjectId) {
      return {
        status: "blocked",
        message: `Only the creator of ${t.reference} (${found.creatorName}) can change its due date, priority, assignees or team. You can change its name or description, or ask ${found.creatorName}.`,
      };
    }
    if (args.teamUnitName && (args.assigneeNames?.length || args.addAssigneeNames?.length || args.removeAssigneeNames?.length)) {
      return ask(["either a team (a business unit) or named assignees, not both"], "A task is for named people or for a whole team.");
    }
    if (t.teamPriority && !args.assigneeNames?.length && (args.addAssigneeNames?.length || args.removeAssigneeNames?.length)) {
      return {
        status: "invalid",
        message: `${t.reference} is a team task: its assignees come from its unit. To name people instead, give the full list of assignees (assigneeNames), which makes it an individual task.`,
      };
    }

    const current = await nameMaps(organizationId, t.assignees.map((a) => a.userId), [t.businessUnitId]);
    const currentNames = t.assignees.map((a) => current.person(a.userId) ?? "Unknown person");
    const body: Record<string, unknown> = {};
    const labels: Record<string, string> = {};
    const changes: RegisterDraftChange[] = [];
    const warnings: string[] = [];
    const at = now();

    if (args.name !== undefined && args.name !== t.name) {
      body.name = args.name;
      changes.push({ field: "name", label: "Task", before: t.name, after: args.name });
    }
    if (args.description !== undefined && args.description !== t.description) {
      body.description = args.description;
      changes.push({ field: "description", label: "Description", before: t.description || null, after: args.description });
    }
    if (args.dueDate !== undefined && args.dueDate !== iso(t.dueDate)) {
      body.dueDate = args.dueDate;
      changes.push({ field: "dueDate", label: "Due", before: dayText(t.dueDate), after: dayText(args.dueDate) });
      const wasOverdue = isOverdue(t, at);
      const willBeOverdue = new Date(`${args.dueDate}T00:00:00.000Z`) < startOfUtcDay(at);
      if (willBeOverdue) warnings.push("The new due date is in the past: the task will show as overdue.");
      else if (wasOverdue) warnings.push(`${t.reference} is overdue today; with the new date it no longer is.`);
      warnings.push("The calendar entry moves to the new date.");
    }
    if (args.priority !== undefined && args.priority !== t.priority) {
      body.priority = args.priority;
      changes.push({ field: "priority", label: "Priority", before: t.priority, after: args.priority });
    }

    if (args.teamUnitName) {
      const u = await teamUnit(organizationId, args.teamUnitName);
      if (isResult(u)) return u;
      if (!(t.teamPriority && t.businessUnitId === u.id)) {
        body.teamPriority = true;
        body.businessUnitId = u.id;
        labels[u.id] = u.name;
        changes.push({ field: "team", label: "Team", before: t.teamPriority ? current.unit(t.businessUnitId) : `individual (${currentNames.join(", ") || "no assignees"})`, after: u.name });
        warnings.push(
          `The assignees are replaced by the members of ${u.name} at the moment it is saved (not you, as the creator). New assignees are notified; anyone no longer assigned loses the task from their list.`,
          ...acceptanceReset(t, null, current)
        );
      }
    } else if (args.assigneeNames?.length || args.addAssigneeNames?.length || args.removeAssigneeNames?.length) {
      const replace = await people(organizationId, args.assigneeNames, "assigneeNames");
      if (isResult(replace)) return replace;
      const add = await people(organizationId, args.addAssigneeNames, "addAssigneeNames");
      if (isResult(add)) return add;
      const remove = await people(organizationId, args.removeAssigneeNames, "removeAssigneeNames");
      if (isResult(remove)) return remove;
      const notAssigned = remove.ids.filter((id) => !t.assignees.some((a) => a.userId === id));
      if (notAssigned.length) {
        return { status: "invalid", message: `${remove.names.filter((_, i) => notAssigned.includes(remove.ids[i]!)).join(", ")} is not assigned to ${t.reference}.` };
      }
      const base = args.assigneeNames?.length ? replace.ids : t.assignees.map((a) => a.userId);
      const next = [...new Set([...base, ...add.ids])].filter((id) => !remove.ids.includes(id));
      const prev = t.assignees.map((a) => a.userId);
      const same = !t.teamPriority && next.length === prev.length && next.every((id) => prev.includes(id));
      if (!same) {
        const nextNames = await nameMaps(organizationId, next, []);
        body.assigneeIds = next;
        if (t.teamPriority) {
          body.teamPriority = false;
          body.businessUnitId = null;
        }
        for (const id of next) labels[id] = nextNames.person(id) ?? "Unknown person";
        changes.push({
          field: "assignees",
          label: "Assignees",
          before: t.teamPriority ? `team ${current.unit(t.businessUnitId)} (${currentNames.join(", ") || "no members"})` : currentNames.join(", ") || "none",
          after: next.map((id) => nextNames.person(id) ?? "Unknown person").join(", ") || "none",
        });
        const added = next.filter((id) => !prev.includes(id));
        const dropped = prev.filter((id) => !next.includes(id));
        if (added.length) warnings.push(`${added.map((id) => nextNames.person(id)).join(", ")} will be notified and must accept.`);
        if (dropped.length) {
          const dn = await nameMaps(organizationId, dropped, []);
          warnings.push(`${dropped.map((id) => dn.person(id)).join(", ")} will no longer be assigned and lose the task from their list.`);
        }
        if (!next.length) warnings.push("No assignees left: the task stays yours until someone is assigned.");
        if (t.teamPriority) warnings.push("This makes it an individual task instead of a team task.");
        warnings.push(...acceptanceReset(t, next, current));
      }
    }

    if (!changes.length) {
      return { status: "invalid", message: `Nothing to change: ${t.reference} already has these values. Ask the user what should change.` };
    }
    const parsed = updateTaskBodySchema.safeParse(body);
    if (!parsed.success) return { status: "invalid", message: schemaIssues(parsed.error) };
    return {
      status: "ok",
      draft: {
        kind: "update_task",
        module: "tasks",
        record: taskRecord(t),
        fields: { ...parsed.data, ...(args.dueDate !== undefined && body.dueDate ? { dueDate: args.dueDate } : {}) },
        labels,
        changes,
        ...(args.reason ? { reason: args.reason } : {}),
        warnings,
      },
    };
  }

  // ── complete ─────────────────────────────────────────────────────────────

  async function completeTask(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    const never = refuseNever(raw);
    if (never) return never;
    const args = proposeTaskKeyArgsSchema.parse(raw ?? {});
    const denied = await can(identity, "update");
    if (denied) return denied;
    const found = await oneTask(identity, organizationId, args);
    if (isResult(found)) return found;
    const t = found.task;
    if (!isOpen(t)) return { status: "blocked", message: `${t.reference} is already complete${t.completedOn ? ` (since ${dayText(t.completedOn)})` : ""}.` };
    const at = now();
    const creator = t.createdBy === identity.subjectId;
    const pending = t.assignees.filter((a) => a.acceptance === "Pending").length;
    const warnings = [
      "Completing locks the task: it cannot be edited or reopened afterwards.",
      ...(creator ? [] : [`${found.creatorName}, who created it, will be notified.`]),
      ...(isOverdue(t, at) ? [`It is overdue (was due ${dayText(t.dueDate)}); completing it clears that.`] : []),
      ...(pending ? [`${pending} assignee(s) never accepted it; completing it is still allowed.`] : []),
      "ALICE has not checked the work itself: only confirm if it is really done.",
    ];
    return {
      status: "ok",
      draft: {
        kind: "complete_task",
        module: "tasks",
        record: taskRecord(t),
        fields: {},
        labels: {},
        changes: [{ field: "status", label: "Status", before: t.status, after: "Complete" }],
        ...(args.reason ? { reason: args.reason } : {}),
        warnings,
      },
    };
  }

  // ── nudge ────────────────────────────────────────────────────────────────

  async function nudgeTask(identity: SecurityIdentity, organizationId: string, raw: unknown): Promise<DraftResult> {
    const never = refuseNever(raw);
    if (never) return never;
    const args = proposeTaskKeyArgsSchema.parse(raw ?? {});
    const denied = await can(identity, "update");
    if (denied) return denied;
    const found = await oneTask(identity, organizationId, args);
    if (isResult(found)) return found;
    const t = found.task;
    if (!isOpen(t)) return locked(t);
    const at = now();
    if (t.nextNudgeAt && t.nextNudgeAt > at) {
      const when = `${t.nextNudgeAt.toISOString().slice(0, 16).replace("T", " ")} UTC`;
      return { status: "blocked", message: `${t.reference} was nudged in the last 24 hours: the next nudge is allowed after ${when}.` };
    }
    const target = t.assignees.filter((a) => a.acceptance !== "Declined");
    if (!target.length) {
      return {
        status: "blocked",
        message: `${t.reference} has no assignee to nudge${t.assignees.length ? " (everyone assigned declined it)" : ""}. ${t.createdBy === identity.subjectId ? "Assign someone first." : `Its creator, ${found.creatorName}, can assign someone.`}`,
      };
    }
    const n = await nameMaps(organizationId, t.assignees.map((a) => a.userId), []);
    const declined = t.assignees.filter((a) => a.acceptance === "Declined");
    const warnings = [
      `${target.map((a) => n.person(a.userId)).join(", ")} will get a reminder notification.`,
      ...(declined.length ? [`${declined.map((a) => n.person(a.userId)).join(", ")} declined it and is not nudged.`] : []),
      "After a nudge the next one is allowed in 24 hours.",
      ...(isOverdue(t, at) ? [`It is overdue (was due ${dayText(t.dueDate)}).`] : []),
    ];
    return {
      status: "ok",
      draft: {
        kind: "nudge_task",
        module: "tasks",
        record: taskRecord(t),
        fields: {},
        labels: Object.fromEntries(target.map((a) => [a.userId, n.person(a.userId) ?? "Unknown person"])),
        changes: [{ field: "nudge", label: "Reminder to", before: null, after: target.map((a) => n.person(a.userId)).join(", ") }],
        ...(args.reason ? { reason: args.reason } : {}),
        warnings,
      },
    };
  }

  return { createTask, updateTask, completeTask, nudgeTask };
}
