/**
 * Tool arguments for ALICE's management review and KPIs & objectives query
 * layer. The model fills these; review-service.ts reads the organisation's
 * reviews, linked tasks and objectives through the module's own scope rules
 * and matches the words in memory. Nothing here is ever passed to Mongo as-is.
 */
import { z } from "zod";
import { REVIEW_INTERVALS } from "../../management-reviews/types";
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

/** The page's schedule states (shared/schedule): completed, overdue, upcoming, needs a date. */
export const REVIEW_STATES = ["completed", "overdue", "upcoming", "needs_date", "scheduled"] as const;

export const queryReviewsArgsSchema = z.object({
  /** Words in the title or reference. */
  text: text(200),
  /** scheduled = every review not completed (overdue + upcoming + needs a date). */
  state: enumOne(REVIEW_STATES),
  interval: enumOne(REVIEW_INTERVALS),
  /** Reviews dated on or after / on or before this day. */
  since: day,
  until: day,
  /** An attendee's name. */
  attendeeName: text(120),
  /** A business unit's name (Business unit reviews). */
  unitName: text(120),
  sort: enumOne(["date_asc", "date_desc"] as const),
  limit: clampedInt(1, 50).optional().default(20),
});
export type QueryReviewsArgs = z.infer<typeof queryReviewsArgsSchema>;

export const getReviewArgsSchema = z.object({
  /** Reference (MR-…), or title words. */
  review: text(200),
  /** next: the next scheduled review; last: the latest held (completed) one; overdue: the earliest overdue one. */
  which: enumOne(["next", "last", "overdue"] as const),
  /** Internal id, only when the page context gives one. Never shown. */
  id: text(40),
});
export type GetReviewArgs = z.infer<typeof getReviewArgsSchema>;

export const queryObjectivesArgsSchema = z.object({
  /** Words in the statement or reference. */
  text: text(200),
  privacy: enumOne(["Organisational", "Business unit"] as const),
  unitName: text(120),
  /** Objectives added on or after this day. */
  addedSince: day,
  /** Internal id, only when the page context gives one (the KPIs page's open objective). Never shown. */
  id: text(40),
  sort: enumOne(["newest", "oldest", "reference"] as const),
  limit: clampedInt(1, 50).optional().default(20),
});
export type QueryObjectivesArgs = z.infer<typeof queryObjectivesArgsSchema>;

export const REVIEW_VIEWS = [
  "overview",
  "next_review",
  "open_actions",
  "inputs",
  "readiness",
  "prepare_inputs",
  "objectives",
] as const;
export type ReviewView = (typeof REVIEW_VIEWS)[number];

export const analyticsReviewsArgsSchema = z.object({
  view: enumOne(REVIEW_VIEWS).default("overview"),
  /** open_actions: last = the latest held review (default); all = every held review. */
  actionsFrom: enumOne(["last", "all"] as const),
  /** inputs / prepare_inputs: a review other than the next scheduled one (reference or title words). */
  review: text(200),
});
export type AnalyticsReviewsArgs = z.infer<typeof analyticsReviewsArgsSchema>;
