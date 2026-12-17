/**
 * Compile ALICE's register query arguments into Mongo filters.
 *
 * Pure and whitelist-only: every field below is chosen here, values are
 * typed by the zod schemas, free text is regex-escaped, and the result
 * always carries organisation, soft-delete and the user's unit scope.
 * The definitions match the app's own (risk display status, score bands,
 * the incident register's "standalone" rule, investigation state).
 */
import { standaloneIncidentClause } from "../../incidents/lib/incident-counts";
import { withScope, type RegisterScope } from "./scope";
import type { QueryIncidentsArgs, QueryRisksArgs } from "./schemas";

export type IncidentTargets = Partial<Record<"P1" | "P2" | "P3" | "P4", number | null>>;

/** Name filters already resolved to ids by the service. */
export type ResolvedNames = {
  unitIds?: string[];
  ownerIds?: string[];
  raisedByIds?: string[];
};

const DAY = 86_400_000;
const HOUR = 3_600_000;

export const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const textRegex = (s: string) => ({ $regex: escapeRegex(s), $options: "i" });

/** "ISO 45001" / "iso45001" / "45001" → regex matching either stored form. */
export function standardRegex(standard: string): { $regex: string; $options: string } {
  const digits = standard.match(/\d{4,5}/)?.[0];
  return digits
    ? { $regex: `^\\s*(iso)?[\\s/-]*${digits}\\b`, $options: "i" }
    : { $regex: `^${escapeRegex(standard.trim())}$`, $options: "i" };
}

/** Clause "8.1" matches "8.1" and "8.1.2"; "A.5" matches "A.5.24". */
export function clauseRegex(clause: string) {
  return { $regex: `^${escapeRegex(clause.trim())}(\\.|$)`, $options: "i" };
}

export function complianceClause(standard?: string, clause?: string): Record<string, unknown> | null {
  if (!standard && !clause) return null;
  return {
    complianceLinks: {
      $elemMatch: {
        ...(standard ? { toolkitId: standardRegex(standard) } : {}),
        ...(clause ? { clauseIds: clauseRegex(clause) } : {}),
      },
    },
  };
}

export function range(
  field: string,
  r: { withinDays?: number; olderThanDays?: number } | undefined,
  now: Date
): Record<string, unknown> | null {
  if (!r || (r.withinDays == null && r.olderThanDays == null)) return null;
  const cond: Record<string, Date> = {};
  if (r.withinDays != null) cond.$gte = new Date(now.getTime() - r.withinDays * DAY);
  if (r.olderThanDays != null) cond.$lt = new Date(now.getTime() - r.olderThanDays * DAY);
  return { [field]: cond };
}

const anyOf = (clauses: Record<string, unknown>[]) =>
  clauses.length === 1 ? clauses[0]! : { $or: clauses };

const notTrue = { $ne: true };

// ── Risks ──────────────────────────────────────────────────────────────────

export const RISK_STATUS_CLAUSE: Record<string, Record<string, unknown>> = {
  Mitigated: { "mitigated.status": true },
  Accepted: { "mitigated.status": notTrue, "accepted.status": true },
  Escalated: { "mitigated.status": notTrue, "accepted.status": notTrue, "escalated.status": true },
  Open: { "mitigated.status": notTrue, "accepted.status": notTrue, "escalated.status": notTrue },
  Unresolved: { "mitigated.status": notTrue, "accepted.status": notTrue },
};

/** App score bands (risks/types riskScoreBand): ≤10 low, ≤15 medium, else high. */
export const BAND_RANGE = {
  low: { $lte: 10 },
  medium: { $gte: 11, $lte: 15 },
  high: { $gte: 16 },
} as const;

const missing = (field: string) => ({
  $or: [{ [field]: { $exists: false } }, { [field]: null }],
});

/** A decision flag set without who/when (RiskStats.dataIssues.noDecider). */
export function decisionNotRecordedClause(): Record<string, unknown> {
  return {
    $or: ["mitigated", "accepted", "escalated"].map((f) => ({
      [`${f}.status`]: true,
      $or: [{ [`${f}.by`]: { $in: [null, ""] } }, { [`${f}.on`]: null }],
    })),
  };
}

export function compileRiskFilter(input: {
  organizationId: string;
  args: QueryRisksArgs;
  names: ResolvedNames;
  scope: RegisterScope;
  now: Date;
}): Record<string, unknown> {
  const { args, names, now } = input;
  const and: Record<string, unknown>[] = [];
  const scoreField = args.scoreOf === "initial" ? "initialScore.total" : "currentScore.total";

  if (args.status?.length) and.push(anyOf(args.status.map((s) => RISK_STATUS_CLAUSE[s]!)));
  if (args.type?.length) and.push({ type: { $in: args.type } });
  if (names.unitIds) and.push({ businessUnitId: { $in: names.unitIds } });
  if (names.ownerIds) and.push({ ownerId: { $in: names.ownerIds } });
  if (names.raisedByIds) and.push({ raisedBy: { $in: names.raisedByIds } });
  if (args.area) and.push({ area: textRegex(args.area) });
  if (args.text) {
    const re = textRegex(args.text);
    and.push({ $or: ["title", "description", "mitigationText", "area", "reference"].map((f) => ({ [f]: re })) });
  }
  if (args.scoreBand?.length) {
    and.push(anyOf(args.scoreBand.map((b) => ({ [scoreField]: BAND_RANGE[b] }))));
  }
  if (args.minScore != null || args.maxScore != null) {
    and.push({
      [scoreField]: {
        ...(args.minScore != null ? { $gte: args.minScore } : {}),
        ...(args.maxScore != null ? { $lte: args.maxScore } : {}),
      },
    });
  }
  const raised = range("raisedOn", args.raised, now);
  if (raised) and.push(raised);
  if (args.review === "overdue") and.push({ nextReviewDate: { $lt: now } });
  if (args.review === "not_set") and.push(missing("nextReviewDate"));
  if (args.review === "due_soon") {
    const until = new Date(now.getTime() + (args.reviewWithinDays ?? 30) * DAY);
    and.push({ nextReviewDate: { $gte: now, $lte: until } });
  }
  if (args.unscored === true) and.push({ "currentScore.likelihood": 1, "currentScore.consequence": 1 });
  if (args.unscored === false) {
    and.push({ $nor: [{ "currentScore.likelihood": 1, "currentScore.consequence": 1 }] });
  }
  if (args.decisionNotRecorded) and.push(decisionNotRecordedClause());
  const compliance = complianceClause(args.standard, args.clause);
  if (compliance) and.push(compliance);
  if (args.sourceModule) and.push({ "source.moduleType": textRegex(args.sourceModule) });

  return withScope(
    { organizationId: input.organizationId, deletedAt: null, ...(and.length ? { $and: and } : {}) },
    input.scope
  );
}

export const RISK_SORT: Record<string, Record<string, 1 | -1>> = {
  score_desc: { "currentScore.total": -1, raisedOn: 1 },
  score_asc: { "currentScore.total": 1, raisedOn: 1 },
  raised_desc: { raisedOn: -1 },
  raised_asc: { raisedOn: 1 },
  review_asc: { nextReviewDate: 1 },
  updated_desc: { updatedAt: -1 },
};

// ── Incidents ──────────────────────────────────────────────────────────────

export const INCIDENT_STATUS_CLAUSE: Record<string, Record<string, unknown>> = {
  Resolved: { "resolved.status": true },
  Escalated: { "resolved.status": notTrue, "escalated.status": true },
  Open: { "resolved.status": notTrue, "escalated.status": notTrue },
  Unresolved: { "resolved.status": notTrue },
};

/** Matches incidents/lib investigationState: resolved → done. */
export const INVESTIGATION_CLAUSE: Record<string, Record<string, unknown>> = {
  done: { $or: [{ "resolved.status": true }, { "investigation.status": "done" }] },
  in_progress: { "resolved.status": notTrue, "investigation.status": "in_progress" },
  not_started: {
    "resolved.status": notTrue,
    "investigation.status": { $nin: ["in_progress", "done"] },
  },
};

/** Incident types that are RIDDOR-reportable by nature (UK). */
export const RIDDOR_TYPES = ["Major injury", "Dangerous occurrence", "Ill health"] as const;

/** Wording for an over-7-day incapacitation ("off work for 9 days"). */
const OVER_SEVEN_DAYS =
  "((signed off|off work|off sick|absent|away from work|unable to work)[^.]{0,40}\\b([89]|[1-9][0-9])\\s*(working\\s*)?days?)|(\\b([89]|[1-9][0-9])\\s*(working\\s*)?days?[^.]{0,25}(off|absen|sick))|over[- ]?7[- ]?days?";

/** Why an incident may need a RIDDOR report; null if nothing suggests it. */
export function riddorReason(row: { incidentType?: unknown; description?: unknown }): string | null {
  const type = typeof row.incidentType === "string" ? row.incidentType : "";
  if (type === "Major injury") return "Major injury: may be a specified injury (report without delay).";
  if (type === "Dangerous occurrence") return "Dangerous occurrence: may be reportable (report without delay).";
  if (type === "Ill health") return "Ill health: may be a reportable occupational disease if diagnosed and work-related.";
  const description = typeof row.description === "string" ? row.description : "";
  if (new RegExp(OVER_SEVEN_DAYS, "i").test(description)) {
    return "Absence over 7 days: an over-7-day injury must be reported within 15 days.";
  }
  return null;
}

/** Target per priority in ms; priorities without a target are skipped. */
export function targetMs(targets: IncidentTargets): Array<{ priority: string; ms: number }> {
  return (["P1", "P2", "P3", "P4"] as const)
    .filter((p) => typeof targets[p] === "number" && (targets[p] as number) > 0)
    .map((p) => ({ priority: p, ms: (targets[p] as number) * HOUR }));
}

export function overTargetClause(targets: IncidentTargets, now: Date): Record<string, unknown> | null {
  const list = targetMs(targets);
  if (!list.length) return null;
  return {
    $or: list.map(({ priority, ms }) => ({
      priority,
      $or: [
        { "resolved.status": true, resolutionTimeMs: { $gt: ms } },
        { "resolved.status": notTrue, raisedOn: { $lt: new Date(now.getTime() - ms) } },
      ],
    })),
  };
}

export function compileIncidentFilter(input: {
  organizationId: string;
  args: QueryIncidentsArgs;
  names: ResolvedNames;
  scope: RegisterScope;
  targets: IncidentTargets;
  now: Date;
}): Record<string, unknown> {
  const { args, names, now } = input;
  const and: Record<string, unknown>[] = [standaloneIncidentClause()];

  if (args.status?.length) and.push(anyOf(args.status.map((s) => INCIDENT_STATUS_CLAUSE[s]!)));
  if (args.priority?.length) and.push({ priority: { $in: args.priority } });
  if (args.incidentType?.length) and.push({ incidentType: { $in: args.incidentType } });
  if (names.unitIds) and.push({ businessUnitId: { $in: names.unitIds } });
  if (names.ownerIds) and.push({ ownerId: { $in: names.ownerIds } });
  if (names.raisedByIds) and.push({ raisedBy: { $in: names.raisedByIds } });
  if (args.area) and.push({ area: textRegex(args.area) });
  if (args.text) {
    const re = textRegex(args.text);
    and.push({
      $or: ["title", "description", "resolution", "area", "reference", "investigation.rootCause"].map(
        (f) => ({ [f]: re })
      ),
    });
  }
  const occurred = range("occurredOn", args.occurred, now);
  if (occurred) {
    // Older incidents may have no occurredOn: fall back to raisedOn.
    const raised = range("raisedOn", args.occurred, now)!;
    and.push({ $or: [occurred, { $and: [missing("occurredOn"), raised] }] });
  }
  const resolved = range("resolved.on", args.resolved, now);
  if (resolved) and.push({ "resolved.status": true, ...resolved });
  if (args.investigation?.length) {
    and.push(anyOf(args.investigation.map((s) => INVESTIGATION_CLAUSE[s]!)));
  }
  if (args.hasRootCause === true) and.push({ "investigation.rootCause": { $exists: true, $nin: [null, ""] } });
  if (args.hasRootCause === false) {
    and.push({ $or: [{ "investigation.rootCause": { $exists: false } }, { "investigation.rootCause": { $in: [null, ""] } }] });
  }
  if (args.overTarget) {
    // No targets set: nothing can be over target (the service says so).
    and.push(overTargetClause(input.targets, now) ?? { _id: null });
  }
  if (args.riddorCandidate) {
    and.push({
      $or: [
        { incidentType: { $in: [...RIDDOR_TYPES] } },
        { description: { $regex: OVER_SEVEN_DAYS, $options: "i" } },
      ],
    });
  }
  const compliance = complianceClause(args.standard, args.clause);
  if (compliance) and.push(compliance);

  return withScope({ organizationId: input.organizationId, deletedAt: null, $and: and }, input.scope);
}

export const INCIDENT_SORT: Record<string, Record<string, 1 | -1>> = {
  occurred_desc: { occurredOn: -1, raisedOn: -1 },
  occurred_asc: { occurredOn: 1, raisedOn: 1 },
  priority: { priority: 1, raisedOn: -1 },
  updated_desc: { updatedAt: -1 },
  resolution_time_desc: { resolutionTimeMs: -1 },
};
