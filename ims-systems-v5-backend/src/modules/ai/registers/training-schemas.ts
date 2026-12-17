/**
 * Tool arguments for ALICE's training query layer (Training & competency).
 * The model fills these; training-service.ts reads the organisation's
 * training data through the base filters in training-compile.ts and computes
 * every derived state (requirement cells, gaps, plan, readiness) with the
 * training module's own rules. Nothing here is ever passed to Mongo as-is.
 */
import { z } from "zod";
import { TRAINING_PERSON_STATUSES, TRAINING_SESSION_STATUSES } from "../../training/types";
import { clampedInt } from "../tools/schemas";
import { enumList, enumOne, text } from "./schemas";

/**
 * Requirement cell states, worded as the hub labels them. The app's states:
 * ok → in_date, soon → due_soon, over → expired, none → missing,
 * grace → induction_window, na → not_applicable (exempt).
 */
export const TRAINING_STATES = ["in_date", "due_soon", "expired", "missing", "induction_window", "not_applicable"] as const;
export type TrainingStateWord = (typeof TRAINING_STATES)[number];

/** The hub's labels for each state word. */
export const TRAINING_STATE_LABELS: Record<TrainingStateWord, string> = {
  in_date: "In date",
  due_soon: "Due soon",
  expired: "Expired",
  missing: "Missing",
  induction_window: "Induction window",
  not_applicable: "N/A",
};

/** Results a record can hold ("Absent" only marks a session outcome; no record is made). */
export const TRAINING_RECORD_RESULTS = ["Pass", "Pass with observations", "Fail"] as const;

export const TRAINING_LEVELS = ["mandatory", "desirable", "exempt"] as const;
export const TRAINING_RSVP_WORDS = ["accepted", "declined", "tentative", "pending", "not_invited"] as const;
export type TrainingRsvpWord = (typeof TRAINING_RSVP_WORDS)[number];

const flag = z.boolean().optional();

export const queryTrainingPeopleArgsSchema = z.object({
  /** Words in name, email, company or manager. */
  text: text(200),
  site: text(80),
  /** Role name or key words, e.g. "welder", "first aider". */
  role: text(80),
  manager: text(120),
  /** Default: Active and Pre-start (Leavers only when asked). */
  status: enumList(TRAINING_PERSON_STATUSES),
  external: flag,
  /** The hub's "fully compliant": every mandatory course in date or due soon. */
  compliant: flag,
  /** Has at least one mandatory course in any of these states. */
  state: enumList(TRAINING_STATES),
  /** Course name or key words: people who must hold it. */
  course: text(120),
  /** Only people with no role (only "All staff" applies). */
  noRole: flag,
  groupBy: enumOne(["site", "role", "manager", "status", "compliance"] as const),
  sort: enumOne(["name_asc", "gaps_desc", "compliance_asc", "start_desc"] as const),
  limit: clampedInt(1, 25).optional().default(10),
});
export type QueryTrainingPeopleArgs = z.infer<typeof queryTrainingPeopleArgsSchema>;

export const queryTrainingMatrixArgsSchema = z.object({
  /** Course name or key words. */
  course: text(120),
  state: enumList(TRAINING_STATES),
  /** Default: mandatory only (what the hub counts as a gap). */
  level: enumList(TRAINING_LEVELS),
  /** Expires within N days (already expired included). */
  dueWithinDays: clampedInt(1, 1095).optional(),
  /** Person name words. */
  person: text(120),
  site: text(80),
  role: text(80),
  manager: text(120),
  groupBy: enumOne(["course", "state", "site", "role", "manager", "person", "month"] as const),
  /** Default severity: the hub's gap order (missing, expired, due soon, induction window), then expiry. */
  sort: enumOne(["severity", "expiry_asc", "person_asc", "course_asc"] as const),
  limit: clampedInt(1, 25).optional().default(10),
});
export type QueryTrainingMatrixArgs = z.infer<typeof queryTrainingMatrixArgsSchema>;

export const queryTrainingRecordsArgsSchema = z.object({
  person: text(120),
  course: text(120),
  result: enumList(TRAINING_RECORD_RESULTS),
  /** Only records dated in the last N days. */
  withinDays: clampedInt(1, 3650).optional(),
  /** Awaiting verification (self-uploads, and results entered with no verifier). */
  awaitingVerification: flag,
  /** Self-uploaded through the public link and not yet verified (not counted by the app). */
  selfUploaded: flag,
  /** Certificate courses with no reference and no file. */
  missingEvidence: flag,
  /** Provider words (contains). */
  provider: text(120),
  groupBy: enumOne(["course", "result", "month", "provider", "person"] as const),
  sort: enumOne(["date_desc", "date_asc", "person_asc"] as const),
  limit: clampedInt(1, 25).optional().default(10),
});
export type QueryTrainingRecordsArgs = z.infer<typeof queryTrainingRecordsArgsSchema>;

export const queryTrainingSessionsArgsSchema = z.object({
  course: text(120),
  /** Default: Planned and Completed (Cancelled only when asked). */
  status: enumList(TRAINING_SESSION_STATUSES),
  /** Sessions in the next N days. */
  upcomingWithinDays: clampedInt(1, 730).optional(),
  /** Sessions in the last N days. */
  pastWithinDays: clampedInt(1, 3650).optional(),
  /** Attendee name words. */
  attendee: text(120),
  /** Sessions with at least one attendee in this RSVP state. */
  rsvp: enumList(TRAINING_RSVP_WORDS),
  /** Provider or trainer words. */
  provider: text(120),
  groupBy: enumOne(["course", "month", "status", "provider"] as const),
  sort: enumOne(["date_asc", "date_desc"] as const),
  limit: clampedInt(1, 25).optional().default(10),
});
export type QueryTrainingSessionsArgs = z.infer<typeof queryTrainingSessionsArgsSchema>;

export const getTrainingPersonArgsSchema = z
  .object({
    name: text(200),
    id: text(64),
  })
  .refine((a) => a.name || a.id, { message: "Give the person's name." });
export type GetTrainingPersonArgs = z.infer<typeof getTrainingPersonArgsSchema>;

export const getTrainingCourseArgsSchema = z
  .object({
    /** Course name or key words, e.g. "first aid", "fire". */
    course: text(120),
    id: text(64),
  })
  .refine((a) => a.course || a.id, { message: "Give the course name." });
export type GetTrainingCourseArgs = z.infer<typeof getTrainingCourseArgsSchema>;

export const getTrainingSessionArgsSchema = z
  .object({
    id: text(64),
    /** Course words, with date to pick one session. */
    course: text(120),
    /** YYYY-MM-DD. */
    date: text(10),
  })
  .refine((a) => a.id || a.course, { message: "Give the session's course (and date)." });
export type GetTrainingSessionArgs = z.infer<typeof getTrainingSessionArgsSchema>;

export const TRAINING_VIEWS = [
  "gaps",
  "expiry_calendar",
  "training_plan",
  "verification_queue",
  "starters_and_leavers",
  "training_readiness",
  "coverage",
  "sessions_rsvp",
] as const;
export type TrainingView = (typeof TRAINING_VIEWS)[number];

export const analyticsTrainingArgsSchema = z.object({
  view: enumOne(TRAINING_VIEWS).pipe(z.enum(TRAINING_VIEWS)),
  /**
   * expiry_calendar: next N days (default: the lead days).
   * training_plan: N months ahead (default 3, the hub's plan).
   * starters_and_leavers: lookback for leavers (default 90).
   * sessions_rsvp: next N days (default 90).
   */
  days: clampedInt(1, 730).optional(),
  months: clampedInt(1, 24).optional(),
  course: text(120),
  site: text(80),
});
export type AnalyticsTrainingArgs = z.infer<typeof analyticsTrainingArgsSchema>;
