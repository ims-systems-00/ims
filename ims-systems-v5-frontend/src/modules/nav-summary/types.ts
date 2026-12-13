export type NavBadge = {
  kind: "count" | "dot";
  value?: number;
  tone?: "warn" | "bad";
};

/**
 * One row of the sidebar hover card. `bad` = late, `soon` = due soon or to
 * manage, `info` = context (never counted in the badge).
 */
export type NavLineTone = "bad" | "soon" | "info";
export type NavLine = { key: string; label: string; count: number; tone: NavLineTone };

/** `action`: the badge counts late work; `soon`: due soon; `ok`: nothing to do. */
export type NavItemStatus = "action" | "soon" | "ok";

/** Live status of one sidebar item. Missing fields mean "nothing to show". */
export type NavStatus = {
  sub?: string;
  /** 0-100 */
  health?: number;
  badge?: NavBadge;
  /** Tasks only: my tasks due today. */
  progress?: { done: number; total: number };
  status?: NavItemStatus;
  /** What the badge is made of, for the hover card. Non-zero lines only. */
  lines?: NavLine[];
};

/** `id` equals the top-level NavItem id. */
export type NavSummaryItem = NavStatus & { id: string };

export type NavSummary = { items: NavSummaryItem[]; generatedAt: string };
