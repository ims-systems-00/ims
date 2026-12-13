/**
 * Activity Log (N1, release 4 Dec 2026): one organisation-wide record of
 * every write, hash-chained so an entry cannot be changed or removed
 * without the chain showing it.
 */

export const ACTIVITY_SOURCES = ["web", "alice", "system", "api"] as const;
export type ActivitySource = (typeof ACTIVITY_SOURCES)[number];

export type ActivityActor = { id: string | null; name: string };

export type ActivityRecordRef = { id: string | null; ref: string | null; title: string | null };

export type ActivityChange = { field: string; from: string | null; to: string | null };

/** What a caller supplies; the log adds seq, hashes and time. */
export type ActivityInput = {
  organizationId: string;
  actor: ActivityActor | null;
  source: ActivitySource;
  module: string;
  action: string;
  record: ActivityRecordRef | null;
  detail: string;
  changes: ActivityChange[];
  /** When it happened (backfill keeps the original time). */
  at?: Date;
  backfilled?: boolean;
};

/** The fields an entry's hash covers. */
export type ActivityHashedFields = {
  organizationId: string;
  seq: number;
  at: Date;
  actor: ActivityActor | null;
  source: ActivitySource;
  module: string;
  action: string;
  record: ActivityRecordRef | null;
  detail: string;
  changes: ActivityChange[];
  backfilled: boolean;
  prevHash: string;
};

export type ActivityEntry = ActivityHashedFields & { id: string; hash: string };

/** An entry as the API returns it: with its sentence. */
export type ActivityEntryView = ActivityEntry & { text: string };

export type ActivityListFilter = {
  module?: string;
  /** A user id, or "automatic" for ALICE and system entries. */
  actor?: string;
  action?: string;
  q?: string;
  from?: Date;
  to?: Date;
  /** Only entries with seq below this (cursor). */
  before?: number;
  limit: number;
};

export type ActivitySummary = {
  today: number;
  people: number;
  records: number;
  automated: number;
  byModule: Record<string, number>;
};

export type ActivityVerdict =
  | { status: "empty"; checked: 0 }
  | { status: "intact"; checked: number }
  | { status: "broken"; checked: number; brokenAtSeq: number; reason: string };
