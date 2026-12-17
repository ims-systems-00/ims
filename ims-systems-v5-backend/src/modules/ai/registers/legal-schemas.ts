/**
 * Tool arguments for ALICE's legal register query layer. The model fills
 * these; legal-service.ts reads the organisation's duties through the base
 * filter in legal-compile.ts and matches the words in memory. Nothing here is
 * ever passed to Mongo as-is.
 */
import { z } from "zod";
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

export const queryLegalDutiesArgsSchema = z.object({
  /** Words in the duty, legislation, reference or "applies to". */
  text: text(200),
  /** Legislation words or a short name (COSHH, PUWER, LOLER, RIDDOR, EPA, …). */
  legislation: text(200),
  /** Words in "applies to" (activities, sites). */
  appliesTo: text(120),
  /** true: at least one evidence item linked; false: none (the page's "Missing"). */
  hasEvidence: z.boolean().optional(),
  /** Duties added on or after / before this day. */
  addedSince: day,
  addedBefore: day,
  /** Duties with evidence added on or after this day. */
  evidenceAddedSince: day,
  groupBy: enumOne(["legislation", "evidence"] as const),
  sort: enumOne(["legislation", "name", "added_desc"] as const),
  limit: clampedInt(1, 50).optional().default(20),
});
export type QueryLegalDutiesArgs = z.infer<typeof queryLegalDutiesArgsSchema>;

export const getLegalDutyArgsSchema = z.object({
  /** Duty name or words, or legislation words / short name (e.g. "COSHH"). */
  duty: text(200),
  /** Internal id, only when the page context gives one. Never shown. */
  id: text(40),
});
export type GetLegalDutyArgs = z.infer<typeof getLegalDutyArgsSchema>;

export const LEGAL_VIEWS = [
  "overview",
  "review_status",
  "coverage",
  "changes",
  "by_legislation",
  "since_last_review",
] as const;
export type LegalView = (typeof LEGAL_VIEWS)[number];

export const analyticsLegalArgsSchema = z.object({
  view: enumOne(LEGAL_VIEWS).default("overview"),
  /** changes: window start (default 1 January of the current year). */
  since: day,
  /** changes: window end (default today). */
  until: day,
});
export type AnalyticsLegalArgs = z.infer<typeof analyticsLegalArgsSchema>;
