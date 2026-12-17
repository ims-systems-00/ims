/**
 * Who may see which tasks: the one rule the Tasks module applies in `list`
 * and `getById`, shared so that every other reader (global search, ALICE, the
 * linked-task lists on other records) applies it too.
 *
 * - No `tasks` read: no tasks at all.
 * - `tasks` manage (Super Admin in the OpenFGA model): every task in the
 *   organisation.
 * - Everyone else: only tasks they created or are assigned to.
 */
import type { Authorizer, SecurityIdentity } from "../../../security";
import { TASKS_RESOURCE } from "../types";

export type TaskAccess = { read: boolean; manage: boolean; subjectId: string };

/** The Mongo clause for tasks this subject created or is assigned to. */
export function ownTasksClause(subjectId: string): Record<string, unknown> {
  return { $or: [{ createdBy: subjectId }, { "assignees.userId": subjectId }] };
}

/** Resolve a user's task access once per request. */
export async function resolveTaskAccess(authorizer: Authorizer, identity: SecurityIdentity): Promise<TaskAccess> {
  const ask = (action: "read" | "manage") =>
    authorizer
      .allow({ identity, action, resourceType: TASKS_RESOURCE, organizationId: identity.organizationId })
      .catch(() => false);
  const read = await ask("read");
  if (!read) return { read: false, manage: false, subjectId: identity.subjectId };
  return { read, manage: await ask("manage"), subjectId: identity.subjectId };
}

/**
 * Add the visibility rule to a task filter. Wrapped in `$and` so it never
 * clashes with an `$or` already in the filter (text search, for one).
 * Callers must check `access.read` first.
 */
export function withTaskVisibility(filter: Record<string, unknown>, access: TaskAccess): Record<string, unknown> {
  if (access.manage) return filter;
  return { $and: [filter, ownTasksClause(access.subjectId)] };
}

/** Whether one task (lean doc or domain) is visible under the rule. */
export function isTaskVisible(
  task: { createdBy?: unknown; assignees?: Array<{ userId?: unknown }> | null },
  access: TaskAccess
): boolean {
  if (!access.read) return false;
  if (access.manage) return true;
  if (String(task.createdBy ?? "") === access.subjectId) return true;
  return (task.assignees ?? []).some((a) => String(a?.userId ?? "") === access.subjectId);
}
