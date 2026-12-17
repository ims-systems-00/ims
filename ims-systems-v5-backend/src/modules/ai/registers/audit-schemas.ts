/**
 * Tool arguments for ALICE's audit, finding and OFI query layer. The model
 * fills these; audit-compile.ts turns them into Mongo filters from a
 * whitelist. Nothing here is ever passed to Mongo as-is.
 */
import { z } from "zod";
import { AUDIT_TYPES } from "../../audits/types";
import { clampedInt } from "../tools/schemas";
import { enumList, enumOne, text } from "./schemas";

/**
 * Audit status, same rule as the app (shared/schedule): Scheduled = not
 * completed; of those, Overdue = start date before today, Upcoming = today
 * or later, Needs date = no start date.
 */
export const AUDIT_STATUSES = ["Scheduled", "Upcoming", "Overdue", "Needs date", "Completed"] as const;
/** NC state: Overdue = open and past its due date. */
export const FINDING_STATES = ["open", "overdue", "closed"] as const;
export const FINDING_KINDS = ["nc", "risk", "ofi"] as const;
/** "Open" = Pending + In Progress (what people mean by open). */
export const OFI_STATUSES = ["Open", "Pending", "In Progress", "Implemented"] as const;
export const OFI_SOURCES = ["audit", "risk", "incident", "other", "none"] as const;

const dateRange = {
  /** Only the last N days. */
  withinDays: clampedInt(1, 3650).optional(),
  /** Only older than N days. */
  olderThanDays: clampedInt(1, 3650).optional(),
};

export const queryAuditsArgsSchema = z.object({
  status: enumList(AUDIT_STATUSES),
  type: enumList(AUDIT_TYPES),
  unitName: text(120),
  auditorName: text(120),
  /** Compliance body (a functional unit, e.g. the certification body). */
  complianceBodyName: text(120),
  /** Words in title, focus area or reference. */
  text: text(200),
  standard: text(40),
  clause: text(20),
  /** Start date in the past window. */
  started: z.object(dateRange).partial().optional(),
  /** Starts within the next N days (not completed). */
  startsWithinDays: clampedInt(1, 730).optional(),
  completed: z.object(dateRange).partial().optional(),
  hasOpenFindings: z.boolean().optional(),
  hasOverdueFindings: z.boolean().optional(),
  /** false = audits with no standard/clause links. */
  linked: z.boolean().optional(),
  groupBy: enumOne(["status", "type", "unit", "auditor", "complianceBody", "month", "standard"] as const),
  sort: enumOne(["start_asc", "start_desc", "completed_desc", "updated_desc"] as const),
  limit: clampedInt(1, 25).optional().default(10),
});
export type QueryAuditsArgs = z.infer<typeof queryAuditsArgsSchema>;

export const queryFindingsArgsSchema = z.object({
  /** nc = non-conformity (default), risk / ofi = recorded on the audit. */
  kind: enumOne(FINDING_KINDS),
  /** NC state (nc only). */
  status: enumList(FINDING_STATES),
  /** NC clause, prefix match ("7.5" matches "7.5.3"). */
  clause: text(20),
  /** Standard the audit is linked to. */
  standard: text(40),
  unitName: text(120),
  auditorName: text(120),
  /** One audit, e.g. AUD-004. */
  auditReference: text(40),
  auditType: enumList(AUDIT_TYPES),
  /** Audit start date in the past window. */
  raised: z.object(dateRange).partial().optional(),
  /** NC due within the next N days (open only). */
  dueWithinDays: clampedInt(1, 365).optional(),
  closed: z.object(dateRange).partial().optional(),
  /** NC closed with no closure note (no evidence recorded). */
  closedWithoutNote: z.boolean().optional(),
  /** Open NC with no due date. */
  noDueDate: z.boolean().optional(),
  text: text(200),
  groupBy: enumOne(["status", "clause", "unit", "audit", "auditor", "month", "standard"] as const),
  sort: enumOne(["due_asc", "raised_desc", "raised_asc", "closed_desc"] as const),
  limit: clampedInt(1, 25).optional().default(10),
});
export type QueryFindingsArgs = z.infer<typeof queryFindingsArgsSchema>;

export const queryOfisArgsSchema = z.object({
  status: enumList(OFI_STATUSES),
  ownerName: text(120),
  unitName: text(120),
  noOwner: z.boolean().optional(),
  source: enumList(OFI_SOURCES),
  /** OFIs that came from one audit, e.g. AUD-001. */
  auditReference: text(40),
  minCost: clampedInt(0, 100_000_000).optional(),
  maxCost: clampedInt(0, 100_000_000).optional(),
  created: z.object(dateRange).partial().optional(),
  implemented: z.object(dateRange).partial().optional(),
  /** Open with no progress note for N days or more. */
  staleDays: clampedInt(7, 3650).optional(),
  standard: text(40),
  clause: text(20),
  text: text(200),
  groupBy: enumOne(["status", "owner", "unit", "source", "month"] as const),
  metric: enumOne(["count", "sum_cost", "avg_days_to_implement"] as const),
  sort: enumOne(["created_desc", "created_asc", "cost_desc", "updated_desc"] as const),
  limit: clampedInt(1, 25).optional().default(10),
});
export type QueryOfisArgs = z.infer<typeof queryOfisArgsSchema>;

export const AUDIT_VIEWS = [
  "programme_coverage",
  "finding_trends",
  "corrective_action_performance",
  "ofi_pipeline",
  "auditor_load",
  "certification_readiness",
] as const;

export const analyticsAuditsArgsSchema = z.object({
  view: enumOne(AUDIT_VIEWS).pipe(z.enum(AUDIT_VIEWS)),
  unitName: text(120),
  /** Lookback (default 365). */
  days: clampedInt(30, 1095).optional(),
  standard: text(40),
  /** certification_readiness: certification audit date (YYYY-MM-DD). */
  targetDate: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").optional()
  ),
});
export type AnalyticsAuditsArgs = z.infer<typeof analyticsAuditsArgsSchema>;
