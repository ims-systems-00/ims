/**
 * Tool arguments for ALICE's risk + incident query layer. The model fills
 * these; the server compiles them into Mongo filters from a whitelist
 * (compile.ts). Nothing here is ever passed to Mongo as-is.
 */
import { z } from "zod";
import { INCIDENT_PRIORITIES, INCIDENT_TYPES } from "../../incidents/types";
import { RISK_TYPES } from "../../risks/types";
import { GUIDANCE_TOPICS } from "../guidance/types";
import { clampedInt } from "../tools/schemas";

/**
 * One value or a list, matched case-insensitively to the allowed values.
 * An unknown value is an error (silently dropping it would widen the query).
 */
export function enumList<const T extends readonly [string, ...string[]]>(values: T) {
  const byLower = new Map(values.map((v) => [v.toLowerCase(), v]));
  return z.preprocess(
    (raw) => {
      if (raw == null || raw === "") return undefined;
      const list = Array.isArray(raw) ? raw : [raw];
      return list.map((v) => (typeof v === "string" ? (byLower.get(v.trim().toLowerCase()) ?? v) : v));
    },
    z.array(z.enum(values)).min(1).optional()
  );
}

export function enumOne<const T extends readonly [string, ...string[]]>(values: T) {
  const byLower = new Map(values.map((v) => [v.toLowerCase(), v]));
  return z.preprocess(
    (raw) =>
      raw == null || raw === ""
        ? undefined
        : typeof raw === "string"
          ? (byLower.get(raw.trim().toLowerCase()) ?? raw)
          : raw,
    z.enum(values).optional()
  );
}

export const text = (max: number) =>
  z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), z.string().trim().max(max).optional());

/** "Unresolved" = Open + Escalated (what people mean by "open"). */
export const RISK_STATUSES = ["Unresolved", "Open", "Escalated", "Accepted", "Mitigated"] as const;
export const INCIDENT_STATUSES = ["Unresolved", "Open", "Escalated", "Resolved"] as const;
export const SCORE_BANDS = ["low", "medium", "high"] as const;
export const INVESTIGATION_STATES = ["not_started", "in_progress", "done"] as const;

const dateRange = {
  /** Only records from the last N days. */
  withinDays: clampedInt(1, 3650).optional(),
  /** Only records older than N days. */
  olderThanDays: clampedInt(1, 3650).optional(),
};

export const queryRisksArgsSchema = z.object({
  status: enumList(RISK_STATUSES),
  type: enumList(RISK_TYPES),
  unitName: text(120),
  ownerName: text(120),
  raisedByName: text(120),
  area: text(120),
  /** Free text over title, description, mitigation and area. */
  text: text(200),
  scoreBand: enumList(SCORE_BANDS),
  minScore: clampedInt(1, 25).optional(),
  maxScore: clampedInt(1, 25).optional(),
  scoreOf: enumOne(["current", "initial"] as const),
  raised: z.object(dateRange).partial().optional(),
  review: enumOne(["overdue", "due_soon", "not_set"] as const),
  /** Window for review = due_soon (default 30). */
  reviewWithinDays: clampedInt(1, 365).optional(),
  unscored: z.boolean().optional(),
  /** Mitigated/accepted/escalated without who/when recorded. */
  decisionNotRecorded: z.boolean().optional(),
  /** Standard ("ISO 45001", "iso45001") and optional clause ("8.1.2"). */
  standard: text(40),
  clause: text(20),
  /** Raised from another module (audits, inspections, ...). */
  sourceModule: text(40),
  groupBy: enumOne(["status", "type", "unit", "owner", "area", "scoreBand", "month"] as const),
  metric: enumOne(["count", "avg_current_score", "avg_score_reduction"] as const),
  sort: enumOne([
    "score_desc",
    "score_asc",
    "raised_desc",
    "raised_asc",
    "review_asc",
    "updated_desc",
  ] as const),
  limit: clampedInt(1, 25).optional().default(10),
});
export type QueryRisksArgs = z.infer<typeof queryRisksArgsSchema>;

export const queryIncidentsArgsSchema = z.object({
  status: enumList(INCIDENT_STATUSES),
  priority: enumList(INCIDENT_PRIORITIES),
  incidentType: enumList(INCIDENT_TYPES),
  unitName: text(120),
  ownerName: text(120),
  raisedByName: text(120),
  area: text(120),
  text: text(200),
  occurred: z.object(dateRange).partial().optional(),
  resolved: z.object(dateRange).partial().optional(),
  investigation: enumList(INVESTIGATION_STATES),
  hasRootCause: z.boolean().optional(),
  /** Past the organisation's resolution target for its priority. */
  overTarget: z.boolean().optional(),
  /** Type or wording suggests a RIDDOR report may be needed. */
  riddorCandidate: z.boolean().optional(),
  standard: text(40),
  clause: text(20),
  groupBy: enumOne(["status", "priority", "type", "unit", "owner", "area", "month", "investigation"] as const),
  metric: enumOne(["count", "mean_resolution_hours", "pct_within_target"] as const),
  sort: enumOne(["occurred_desc", "occurred_asc", "priority", "updated_desc", "resolution_time_desc"] as const),
  limit: clampedInt(1, 25).optional().default(10),
});
export type QueryIncidentsArgs = z.infer<typeof queryIncidentsArgsSchema>;

/** One record by reference ("RK-014" / "INC-003") or id. */
export const getRegisterRecordArgsSchema = z
  .object({
    reference: text(40),
    id: text(40),
  })
  .refine((a) => a.reference || a.id, { message: "Give reference (e.g. RK-014) or id." });
export type GetRegisterRecordArgs = z.infer<typeof getRegisterRecordArgsSchema>;

export const REGISTER_VIEWS = [
  "risk_matrix",
  "register_health",
  "review_due",
  "incident_trends",
  "repeat_incidents",
  "resolution_performance",
  "audit_readiness",
] as const;

export const analyticsRegistersArgsSchema = z.object({
  view: enumOne(REGISTER_VIEWS).pipe(z.enum(REGISTER_VIEWS)),
  unitName: text(120),
  /** Lookback for trends / repeats / performance (default 365, repeats 90). */
  days: clampedInt(7, 1095).optional(),
  /** review_due window (default 30). */
  withinDays: clampedInt(1, 365).optional(),
  standard: text(40),
});
export type AnalyticsRegistersArgs = z.infer<typeof analyticsRegistersArgsSchema>;

export const getGuidanceArgsSchema = z.object({
  topic: enumOne(GUIDANCE_TOPICS).pipe(z.enum(GUIDANCE_TOPICS)),
  standard: text(40),
  focus: text(80),
});
export type GetGuidanceArgs = z.infer<typeof getGuidanceArgsSchema>;
