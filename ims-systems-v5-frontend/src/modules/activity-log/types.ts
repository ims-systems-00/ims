import type { ChainIntegrity } from "@/shared/components/integrity-banner";

export type ActivitySource = "web" | "alice" | "system" | "api";

export type ActivityEntry = {
  id: string;
  organizationId: string;
  seq: number;
  at: string;
  actor: { id: string | null; name: string } | null;
  source: ActivitySource;
  module: string;
  action: string;
  record: { id: string | null; ref: string | null; title: string | null } | null;
  detail: string;
  changes: { field: string; from: string | null; to: string | null }[];
  backfilled: boolean;
  prevHash: string;
  hash: string;
  /** The entry as a sentence: "Ana Ruiz raised RK-0042 Forklift tip-over". */
  text: string;
};

export type ActivityPage = { items: ActivityEntry[]; next: number | null };

export type ActivitySummary = {
  today: number;
  people: number;
  records: number;
  automated: number;
  byModule: Record<string, number>;
};

export type ActivityVerdict = ChainIntegrity;

export type ActivityRange = "all" | "today" | "week";

export type ActivityFilter = {
  q?: string;
  module?: string;
  /** A user id, or "automatic". */
  actor?: string;
  range?: ActivityRange;
};
