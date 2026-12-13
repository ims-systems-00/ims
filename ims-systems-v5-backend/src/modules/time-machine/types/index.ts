/**
 * Time machine: dated events across modules. Read only, nothing persisted.
 */
export const TIMELINE_KINDS = [
  "lapse",
  "incident",
  "rating",
  "review",
  "renewal",
  "risk",
] as const;
/** Ordered by importance; used when the result must be truncated. */
export type TimelineKind = (typeof TIMELINE_KINDS)[number];

export type TimelineEvent = {
  id: string;
  /** UTC day, YYYY-MM-DD. */
  day: string;
  kind: TimelineKind;
  module: string;
  title: string;
  reference?: string;
  href?: string;
};

export type TimelineRange = { from: string; to: string };

export type TimelineResult = {
  events: TimelineEvent[];
  /** Sources that failed; the rest of the timeline is still valid. */
  unavailable: string[];
  truncated: boolean;
};

export const MAX_TIMELINE_EVENTS = 500;
