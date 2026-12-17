/**
 * The record list scope (risks, incidents, audits, OFIs), applied to every
 * ALICE read.
 *
 * Same rule as the modules themselves (risk / incident / audit / ofi
 * repository `applyListScope`, global search): Super Admin and auditors see every unit;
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

// ── Privacy-scoped modules (management reviews, KPIs & objectives) ─────────

/**
 * Management reviews and KPIs & objectives scope by privacy, not by an
 * unassigned unit (`withOrganisational` list scope in the app): a scoped user
 * sees "Organisational" records (Head of Service and Basic only, the same
 * flag as includeUnassigned) plus records in their own units.
 *
 * - reviews: the repository's list rule (unit in scope, or Organisational),
 *   AND the service's getById rule (`scopeAllowsUnit` on businessUnitId), so
 *   ALICE never shows a review any page of the app would refuse. An
 *   Organisational review that still carries another unit's id is therefore
 *   hidden from a scoped user (the review sheet refuses it too).
 * - kpis: the repository's list rule (Business unit privacy and unit in
 *   scope, or Organisational) AND the service's getById rule.
 */
export type PrivacyScopedKind = "reviews" | "kpis";

export function privacyScopeClause(scope: RegisterScope, kind: PrivacyScopedKind): Record<string, unknown> | null {
  if (scope.mode === "all") return null;
  const inUnits = { businessUnitId: { $in: scope.businessUnitIds } };
  const unassigned = { $or: [{ businessUnitId: { $exists: false } }, { businessUnitId: null }, { businessUnitId: "" }] };
  const list: Record<string, unknown>[] = [kind === "kpis" ? { privacy: "Business unit", ...inUnits } : inUnits];
  if (scope.includeUnassigned) list.push({ privacy: "Organisational" });
  const byId: Record<string, unknown>[] = [inUnits, ...(scope.includeUnassigned ? [unassigned] : [])];
  return { $and: [{ $or: list }, { $or: byId }] };
}

export function withPrivacyScope(
  filter: Record<string, unknown>,
  scope: RegisterScope,
  kind: PrivacyScopedKind
): Record<string, unknown> {
  const clause = privacyScopeClause(scope, kind);
  if (!clause) return filter;
  return { ...filter, $and: [...((filter.$and as unknown[]) ?? []), clause] };
}

/** Same rule for one loaded record. */
export function privacyScopeAllows(
  scope: RegisterScope,
  record: { privacy?: unknown; businessUnitId?: unknown },
  kind: PrivacyScopedKind
): boolean {
  if (scope.mode === "all") return true;
  const unit = typeof record.businessUnitId === "string" && record.businessUnitId ? record.businessUnitId : null;
  const inUnits = unit !== null && scope.businessUnitIds.includes(unit);
  const listOk =
    (kind === "kpis" ? record.privacy === "Business unit" && inUnits : inUnits) ||
    (scope.includeUnassigned && record.privacy === "Organisational");
  const byIdOk = unit ? inUnits : scope.includeUnassigned;
  return listOk && byIdOk;
}
