/**
 * Compile ALICE's audit, finding and OFI arguments into Mongo filters.
 *
 * Pure and whitelist-only, like compile.ts: fields are chosen here, values
 * are typed by audit-schemas.ts, free text is regex-escaped, and every
 * result carries organisation, soft-delete and the user's unit scope.
 * Definitions match the app: audit status from shared/schedule, OFI status
 * from implemented.status, NC overdue = open and past its due date.
 */
import { Types } from "mongoose";
import { scheduleFilter, startOfUtcDay } from "../../../shared/schedule/schedule-state";
import type { QueryAuditsArgs, QueryFindingsArgs, QueryOfisArgs } from "./audit-schemas";
import { clauseRegex, complianceClause, escapeRegex, range, standardRegex } from "./compile";
import { withScope, type RegisterScope } from "./scope";

const DAY = 86_400_000;

export type AuditNames = {
  unitIds?: string[];
  auditorIds?: string[];
  bodyIds?: string[];
  ownerIds?: string[];
  /** auditReference resolved to one audit id (in scope). */
  auditIds?: string[];
};

const textRegex = (s: string) => ({ $regex: escapeRegex(s), $options: "i" });
const anyOf = (clauses: Record<string, unknown>[]) => (clauses.length === 1 ? clauses[0]! : { $or: clauses });
const missing = (field: string) => ({ $or: [{ [field]: { $exists: false } }, { [field]: null }, { [field]: "" }] });

/** "iso9001" → "ISO 9001"; "iso27001" → "ISO 27001"; anything else as stored. */
export function standardLabel(toolkitId: unknown): string {
  const raw = typeof toolkitId === "string" ? toolkitId.trim() : "";
  if (!raw) return "(not linked)";
  const m = raw.match(/^iso[\s/-]*(\d{4,5})(.*)$/i);
  return m ? `ISO ${m[1]}${m[2] ?? ""}` : raw;
}

// ── Audits ─────────────────────────────────────────────────────────────────

export function auditStatusClause(status: string, today: Date): Record<string, unknown> {
  switch (status) {
    case "Completed":
      return { "completed.status": true };
    case "Upcoming":
      return scheduleFilter("upcoming", "startDate", today);
    case "Overdue":
      return scheduleFilter("overdue", "startDate", today);
    case "Needs date":
      return scheduleFilter("needs-date", "startDate", today);
    default:
      return { "completed.status": { $ne: true } };
  }
}

/** Status for one audit row (same rule as auditStatusClause). */
export function auditStatusOf(doc: Record<string, unknown>, today: Date): string {
  if ((doc.completed as { status?: boolean } | undefined)?.status) return "Completed";
  const start = doc.startDate instanceof Date ? doc.startDate : null;
  if (!start) return "Needs date";
  return start < today ? "Overdue" : "Upcoming";
}

export function auditStatusExpr(today: Date) {
  return {
    $switch: {
      branches: [
        { case: { $eq: ["$completed.status", true] }, then: "Completed" },
        { case: { $eq: [{ $ifNull: ["$startDate", null] }, null] }, then: "Needs date" },
        { case: { $lt: ["$startDate", today] }, then: "Overdue" },
      ],
      default: "Upcoming",
    },
  };
}

export function compileAuditFilter(input: {
  organizationId: string;
  args: QueryAuditsArgs;
  names: AuditNames;
  scope: RegisterScope;
  now: Date;
}): Record<string, unknown> {
  const { args, names, now } = input;
  const today = startOfUtcDay(now);
  const and: Record<string, unknown>[] = [];
  if (args.status?.length) and.push(anyOf(args.status.map((s) => auditStatusClause(s, today))));
  if (args.type?.length) and.push({ type: { $in: args.type } });
  if (names.unitIds) and.push({ businessUnitId: { $in: names.unitIds } });
  if (names.auditorIds) and.push({ auditorId: { $in: names.auditorIds } });
  if (names.bodyIds) and.push({ complianceBodyId: { $in: names.bodyIds } });
  if (args.text) {
    const re = textRegex(args.text);
    and.push({ $or: ["title", "focusArea", "reference"].map((f) => ({ [f]: re })) });
  }
  const compliance = complianceClause(args.standard, args.clause);
  if (compliance) and.push(compliance);
  const started = range("startDate", args.started, now);
  if (started) and.push(started);
  if (args.startsWithinDays != null) {
    and.push({
      "completed.status": { $ne: true },
      startDate: { $gte: today, $lte: new Date(today.getTime() + (args.startsWithinDays + 1) * DAY - 1) },
    });
  }
  const completed = range("completed.on", args.completed, now);
  if (completed) and.push({ "completed.status": true }, completed);
  if (args.hasOpenFindings) and.push({ identifications: { $elemMatch: { status: "open" } } });
  if (args.hasOverdueFindings) {
    and.push({ identifications: { $elemMatch: { status: "open", dueDate: { $lt: today } } } });
  }
  if (args.linked === true) and.push({ "complianceLinks.0": { $exists: true } });
  if (args.linked === false) and.push({ "complianceLinks.0": { $exists: false } });

  return withScope(
    { organizationId: input.organizationId, deletedAt: null, ...(and.length ? { $and: and } : {}) },
    input.scope
  );
}

export const AUDIT_SORT: Record<string, Record<string, 1 | -1>> = {
  start_asc: { startDate: 1, reference: 1 },
  start_desc: { startDate: -1, reference: 1 },
  completed_desc: { "completed.on": -1, startDate: -1 },
  updated_desc: { updatedAt: -1 },
};

// ── Findings (embedded in audits) ──────────────────────────────────────────

export const FINDING_FIELD = { nc: "identifications", risk: "risks", ofi: "ofis" } as const;

/**
 * Aggregation stages up to one row per finding: audit match (with scope),
 * unwind into `f`, then the finding-level match.
 */
export function compileFindingStages(input: {
  organizationId: string;
  args: QueryFindingsArgs;
  names: AuditNames;
  scope: RegisterScope;
  now: Date;
}): Record<string, unknown>[] {
  const { args, names, now } = input;
  const kind = args.kind ?? "nc";
  const today = startOfUtcDay(now);
  const audit: Record<string, unknown>[] = [];
  if (names.unitIds) audit.push({ businessUnitId: { $in: names.unitIds } });
  if (names.auditorIds) audit.push({ auditorId: { $in: names.auditorIds } });
  // Aggregation does not cast ids the way find() does.
  if (names.auditIds) audit.push({ _id: { $in: names.auditIds.map((id) => new Types.ObjectId(id)) } });
  if (args.auditType?.length) audit.push({ type: { $in: args.auditType } });
  if (args.standard) audit.push({ complianceLinks: { $elemMatch: { toolkitId: standardRegex(args.standard) } } });
  const raised = range("startDate", args.raised, now);
  if (raised) audit.push(raised);
  const auditMatch = withScope(
    { organizationId: input.organizationId, deletedAt: null, ...(audit.length ? { $and: audit } : {}) },
    input.scope
  );

  const f: Record<string, unknown>[] = [];
  if (kind === "nc") {
    if (args.status?.length) {
      f.push(
        anyOf(
          args.status.map((s) =>
            s === "closed"
              ? { "f.status": "closed" }
              : s === "overdue"
                ? { "f.status": "open", "f.dueDate": { $lt: today } }
                : { "f.status": "open" }
          )
        )
      );
    }
    if (args.clause) f.push({ "f.clause": clauseRegex(args.clause) });
    if (args.dueWithinDays != null) {
      f.push({
        "f.status": "open",
        "f.dueDate": { $gte: today, $lte: new Date(today.getTime() + (args.dueWithinDays + 1) * DAY - 1) },
      });
    }
    const closed = range("f.closedOn", args.closed, now);
    if (closed) f.push({ "f.status": "closed" }, closed);
    if (args.closedWithoutNote) f.push({ "f.status": "closed" }, missing("f.closureNote"));
    if (args.noDueDate) f.push({ "f.status": "open" }, { $or: [{ "f.dueDate": { $exists: false } }, { "f.dueDate": null }] });
  }
  if (args.text) {
    const re = textRegex(args.text);
    const fields =
      kind === "nc"
        ? ["f.nonConformity", "f.rootCause", "f.closureNote"]
        : kind === "risk"
          ? ["f.title", "f.description"]
          : ["f.title", "f.opportunityForImprovement"];
    f.push({ $or: fields.map((x) => ({ [x]: re })) });
  }

  return [
    { $match: auditMatch },
    {
      $project: {
        reference: 1,
        title: 1,
        type: 1,
        businessUnitId: 1,
        auditorId: 1,
        startDate: 1,
        completed: 1,
        complianceLinks: 1,
        f: `$${FINDING_FIELD[kind]}`,
      },
    },
    { $unwind: "$f" },
    ...(f.length ? [{ $match: { $and: f } }] : []),
  ];
}

export function findingStateExpr(today: Date) {
  return {
    $switch: {
      branches: [
        { case: { $eq: ["$f.status", "closed"] }, then: "closed" },
        { case: { $and: [{ $ne: [{ $ifNull: ["$f.dueDate", null] }, null] }, { $lt: ["$f.dueDate", today] }] }, then: "overdue" },
      ],
      default: "open, not overdue",
    },
  };
}

export function findingStateOf(f: Record<string, unknown>, today: Date): "open" | "overdue" | "closed" {
  if (f.status === "closed") return "closed";
  return f.dueDate instanceof Date && f.dueDate < today ? "overdue" : "open";
}

export const FINDING_SORT: Record<string, Record<string, 1 | -1>> = {
  due_asc: { "f.dueDate": 1, startDate: 1 },
  raised_desc: { startDate: -1, reference: 1 },
  raised_asc: { startDate: 1, reference: 1 },
  closed_desc: { "f.closedOn": -1 },
};

// ── OFIs ───────────────────────────────────────────────────────────────────

export const OFI_STATUS_CLAUSE: Record<string, Record<string, unknown>> = {
  Open: { "implemented.status": { $ne: "Implemented" } },
  Pending: { $or: [{ "implemented.status": "Pending" }, { "implemented.status": { $exists: false } }] },
  "In Progress": { "implemented.status": "In Progress" },
  Implemented: { "implemented.status": "Implemented" },
};

const SOURCE_RE = {
  audit: /^audits?$/i,
  risk: /^risks?$/i,
  incident: /^incidents?$/i,
};

export function ofiSourceClause(source: string): Record<string, unknown> {
  if (source === "none") return { $or: [{ source: { $exists: false } }, { source: null }] };
  if (source === "other") {
    return {
      "source.moduleType": { $exists: true, $nin: [null, ""] },
      $nor: Object.values(SOURCE_RE).map((re) => ({ "source.moduleType": re })),
    };
  }
  return { "source.moduleType": SOURCE_RE[source as keyof typeof SOURCE_RE] };
}

export function ofiSourceOf(doc: Record<string, unknown>): string {
  const type = (doc.source as { moduleType?: string } | undefined)?.moduleType ?? "";
  if (!type) return "none";
  for (const [k, re] of Object.entries(SOURCE_RE)) if (re.test(type)) return k;
  return "other";
}

/** Last sign of progress: newest activity entry, else creation. */
export const OFI_LAST_ACTIVITY_EXPR = {
  $ifNull: [{ $max: "$activity.at" }, "$createdOn"],
};

export function compileOfiFilter(input: {
  organizationId: string;
  args: QueryOfisArgs;
  names: AuditNames;
  scope: RegisterScope;
  now: Date;
}): Record<string, unknown> {
  const { args, names, now } = input;
  const and: Record<string, unknown>[] = [];
  if (args.status?.length) and.push(anyOf(args.status.map((s) => OFI_STATUS_CLAUSE[s]!)));
  if (names.ownerIds) and.push({ ownerId: { $in: names.ownerIds } });
  if (names.unitIds) and.push({ businessUnitId: { $in: names.unitIds } });
  if (args.noOwner) and.push(missing("ownerId"));
  if (args.source?.length) and.push(anyOf(args.source.map(ofiSourceClause)));
  if (names.auditIds) and.push({ "source.moduleType": SOURCE_RE.audit, "source.moduleId": { $in: names.auditIds } });
  if (args.minCost != null || args.maxCost != null) {
    and.push({
      cost: {
        ...(args.minCost != null ? { $gte: args.minCost } : {}),
        ...(args.maxCost != null ? { $lte: args.maxCost } : {}),
      },
    });
  }
  const created = range("createdOn", args.created, now);
  if (created) and.push(created);
  const implemented = range("implemented.on", args.implemented, now);
  if (implemented) and.push(OFI_STATUS_CLAUSE.Implemented!, implemented);
  if (args.staleDays != null) {
    const cutoff = new Date(now.getTime() - args.staleDays * DAY);
    and.push(OFI_STATUS_CLAUSE.Open!, { $expr: { $lt: [OFI_LAST_ACTIVITY_EXPR, cutoff] } });
  }
  const compliance = complianceClause(args.standard, args.clause);
  if (compliance) and.push(compliance);
  if (args.text) {
    const re = textRegex(args.text);
    and.push({ $or: ["title", "opportunityForImprovement", "reference"].map((f) => ({ [f]: re })) });
  }
  return withScope(
    { organizationId: input.organizationId, deletedAt: null, ...(and.length ? { $and: and } : {}) },
    input.scope
  );
}

export const OFI_SORT: Record<string, Record<string, 1 | -1>> = {
  created_desc: { createdOn: -1, reference: 1 },
  created_asc: { createdOn: 1, reference: 1 },
  cost_desc: { cost: -1, createdOn: 1 },
  updated_desc: { updatedAt: -1 },
};

export const OFI_STATUS_EXPR = {
  $switch: {
    branches: [
      { case: { $eq: ["$implemented.status", "Implemented"] }, then: "Implemented" },
      { case: { $eq: ["$implemented.status", "In Progress"] }, then: "In Progress" },
    ],
    default: "Pending",
  },
};

export const OFI_SOURCE_EXPR = {
  $switch: {
    branches: [
      { case: { $eq: [{ $ifNull: ["$source.moduleType", ""] }, ""] }, then: "none" },
      { case: { $regexMatch: { input: "$source.moduleType", regex: SOURCE_RE.audit } }, then: "audit" },
      { case: { $regexMatch: { input: "$source.moduleType", regex: SOURCE_RE.risk } }, then: "risk" },
      { case: { $regexMatch: { input: "$source.moduleType", regex: SOURCE_RE.incident } }, then: "incident" },
    ],
    default: "other",
  },
};
