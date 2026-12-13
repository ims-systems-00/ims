export const TIMELINE_KINDS = [
  "lapse",
  "renewal",
  "review",
  "incident",
  "risk",
  "rating",
] as const;
export type TimelineKind = (typeof TIMELINE_KINDS)[number];

export const KIND_LABEL: Record<TimelineKind, string> = {
  lapse: "Expiry or lapse",
  renewal: "Renewal",
  review: "Audit or review",
  incident: "Incident",
  risk: "Risk",
  rating: "Rating change",
};

export const KIND_COLOR: Record<TimelineKind, string> = {
  lapse: "var(--destructive)",
  renewal: "var(--success)",
  review: "var(--primary)",
  incident: "var(--warning)",
  risk: "var(--muted-foreground)",
  rating: "var(--info)",
};

export type TimelineEvent = {
  id: string;
  day: string;
  kind: TimelineKind;
  module: string;
  title: string;
  reference?: string;
  href?: string;
};

export type TimelineResult = {
  events: TimelineEvent[];
  unavailable: string[];
  truncated: boolean;
};
