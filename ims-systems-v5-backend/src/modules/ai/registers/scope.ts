/**
 * The risk and incident list scope, applied to every ALICE read.
 *
 * Same rule as the registers themselves (risk.repository / incident.repository
 * `applyListScope`, global search): Super Admin and auditors see every unit;
 * Head of Service and Basic users see their own functional units plus
 * unassigned records; External users see their own units only. The app
 * passes the real port in auth0-openfga mode; the development stub sees all,
 * as the register pages do.
 */
import type { SecurityIdentity } from "../../../security";

export type RegisterScope =
  | { mode: "all" }
  | { mode: "businessUnits"; businessUnitIds: string[]; includeUnassigned: boolean };

export type RegisterScopePort = {
  resolveScope(input: { organizationId: string; subjectId: string }): Promise<RegisterScope>;
};

/** Development stub: every unit (matches the register routes without a list scope). */
export const ALL_UNITS_SCOPE: RegisterScopePort = {
  async resolveScope() {
    return { mode: "all" };
  },
};

/** Resolve for one viewer. An error narrows to nothing, never widens. */
export async function resolveRegisterScope(
  port: RegisterScopePort | null | undefined,
  identity: SecurityIdentity,
  organizationId: string
): Promise<RegisterScope> {
  try {
    return await (port ?? ALL_UNITS_SCOPE).resolveScope({
      organizationId,
      subjectId: identity.subjectId,
    });
  } catch {
    return { mode: "businessUnits", businessUnitIds: [], includeUnassigned: false };
  }
}

/** Mongo clause for the scope; null when it allows every unit. */
export function scopeClause(scope: RegisterScope): Record<string, unknown> | null {
  if (scope.mode === "all") return null;
  const clauses: Record<string, unknown>[] = [
    { businessUnitId: { $in: scope.businessUnitIds } },
  ];
  if (scope.includeUnassigned) {
    clauses.push({
      $or: [{ businessUnitId: { $exists: false } }, { businessUnitId: null }, { businessUnitId: "" }],
    });
  }
  return { $or: clauses };
}

/** `filter` AND the scope (returns a new object). */
export function withScope(
  filter: Record<string, unknown>,
  scope: RegisterScope
): Record<string, unknown> {
  const clause = scopeClause(scope);
  if (!clause) return filter;
  return { ...filter, $and: [...((filter.$and as unknown[]) ?? []), clause] };
}

/** Whether one record's unit is inside the scope (for single-record reads). */
export function scopeAllowsRecord(scope: RegisterScope, businessUnitId: unknown): boolean {
  if (scope.mode === "all") return true;
  const unit = typeof businessUnitId === "string" ? businessUnitId : null;
  if (!unit) return scope.includeUnassigned;
  return scope.businessUnitIds.includes(unit);
}
