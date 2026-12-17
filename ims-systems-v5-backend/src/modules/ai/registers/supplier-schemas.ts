/**
 * Tool arguments for ALICE's supplier query layer (the Approved Supplier List).
 * The model fills these; supplier-compile.ts turns the stored-field filters
 * into Mongo from a whitelist, and supplier-service.ts computes the derived
 * states (document state, issues, next evaluation) with the ASL's own rules.
 * Nothing here is ever passed to Mongo as-is.
 */
import { z } from "zod";
import { ASL_CRITICALITIES, ASL_STATUSES } from "../../supplier/types";
import { clampedInt } from "../tools/schemas";
import { enumList, enumOne, text } from "./schemas";

/**
 * Issue words, from the app's collectIssues (one-to-one, except that "eval"
 * is split into never_evaluated and eval_overdue).
 */
export const SUPPLIER_ISSUES = [
  "doc_expired",
  "doc_missing",
  "doc_expiring",
  "never_evaluated",
  "eval_overdue",
  "eval_due_soon",
  "low_score",
  "reqs_not_recorded",
] as const;
export type SupplierIssueWord = (typeof SUPPLIER_ISSUES)[number];

/**
 * Document states. On file: expired, expiring (within the lead days or
 * expiringWithinDays), ok, or no_expiry_date (the app treats a document with
 * no expiry as not on file). missing = a required document not on file.
 */
export const SUPPLIER_DOC_STATES = ["expired", "expiring", "ok", "no_expiry_date", "missing"] as const;

const flag = z.boolean().optional();
const score = z.preprocess(
  (v) => (typeof v === "string" && v.trim() !== "" ? Number(v) : v),
  z.number().min(1).max(5).optional()
);

export const querySuppliersArgsSchema = z.object({
  /** Exact supplier reference, e.g. ASL-M3K9ZQ-AB12 or SUP-004. */
  reference: text(40),
  /** Words in name, category, contact, email or scope of supply. */
  text: text(200),
  /** Category words, e.g. "calibration", "contractor" (contains). */
  category: text(100),
  criticality: enumList(ASL_CRITICALITIES),
  /** Default: every status except Removed. */
  status: enumList(ASL_STATUSES),
  /** A standard the supplier holds, e.g. "ISO 9001" (contains). */
  standard: text(40),
  /** Any of these issues (the hub's attention rules). */
  issue: enumList(SUPPLIER_ISSUES),
  /** true = at least one issue; false = none. */
  hasIssues: flag,
  noEmail: flag,
  /** Next evaluation due within N days (overdue included). */
  evalDueWithinDays: clampedInt(1, 730).optional(),
  /** Last evaluation score below this (1–5). */
  lastScoreBelow: score,
  includeRemoved: flag,
  groupBy: enumOne(["status", "category", "criticality", "issue", "standard"] as const),
  sort: enumOne(["name_asc", "next_eval_asc", "issues_desc", "score_asc", "updated_desc"] as const),
  limit: clampedInt(1, 25).optional().default(10),
});
export type QuerySuppliersArgs = z.infer<typeof querySuppliersArgsSchema>;

export const querySupplierDocumentsArgsSchema = z.object({
  state: enumList(SUPPLIER_DOC_STATES),
  /** Document type words, e.g. "insurance", "RAMS", "UKAS" (contains). */
  docType: text(80),
  /** Only documents the supplier's criticality or category requires. */
  requiredOnly: flag,
  /** Supplier name or reference words. */
  supplier: text(200),
  category: text(100),
  criticality: enumList(ASL_CRITICALITIES),
  supplierStatus: enumList(ASL_STATUSES),
  /** "expiring" window in days (default: the organisation's lead days). */
  expiringWithinDays: clampedInt(1, 730).optional(),
  /** Expired or expiring documents not chased since they expired (or not chased at all). */
  notChased: flag,
  includeRemoved: flag,
  groupBy: enumOne(["type", "state", "supplier", "month"] as const),
  sort: enumOne(["expiry_asc", "supplier_asc"] as const),
  limit: clampedInt(1, 25).optional().default(10),
});
export type QuerySupplierDocumentsArgs = z.infer<typeof querySupplierDocumentsArgsSchema>;

export const queryEvaluationsArgsSchema = z.object({
  /** Supplier name or reference words. */
  supplier: text(200),
  category: text(100),
  criticality: enumList(ASL_CRITICALITIES),
  /** Only evaluations scoring below this (1–5). */
  scoreBelow: score,
  /** Only evaluations in the last N days. */
  withinDays: clampedInt(1, 3650).optional(),
  /** Who recorded it (contains). */
  by: text(120),
  /** Only each supplier's latest evaluation. */
  latestOnly: flag,
  groupBy: enumOne(["supplier", "month", "by"] as const),
  sort: enumOne(["date_desc", "date_asc", "score_asc"] as const),
  limit: clampedInt(1, 25).optional().default(10),
});
export type QueryEvaluationsArgs = z.infer<typeof queryEvaluationsArgsSchema>;

export const getSupplierArgsSchema = z
  .object({
    /** Reference, or the supplier's name. */
    reference: text(200),
    name: text(200),
    id: text(64),
  })
  .refine((a) => a.reference || a.name || a.id, { message: "Give the supplier's name or reference." });
export type GetSupplierArgs = z.infer<typeof getSupplierArgsSchema>;

export const SUPPLIER_VIEWS = [
  "attention",
  "document_health",
  "evaluation_queue",
  "score_trends",
  "asl_readiness",
  "supplier_incidents",
  "chasing",
] as const;

export const analyticsSuppliersArgsSchema = z.object({
  view: enumOne(SUPPLIER_VIEWS).pipe(z.enum(SUPPLIER_VIEWS)),
  /**
   * evaluation_queue: due within N days (default 30, the app's window).
   * supplier_incidents / score_trends: lookback (default 365).
   */
  days: clampedInt(1, 1095).optional(),
  criticality: enumList(ASL_CRITICALITIES),
  category: text(100),
});
export type AnalyticsSuppliersArgs = z.infer<typeof analyticsSuppliersArgsSchema>;
