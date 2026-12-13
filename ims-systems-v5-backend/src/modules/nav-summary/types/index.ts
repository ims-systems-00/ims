/**
 * Sidebar status: one line, optional health and badge per module.
 * Dashboard and Notifications are absent: the client already has those queries.
 */
export const NAV_SUMMARY_IDS = [
  "tender",
  "compliance",
  "documents",
  "inventory",
  "training",
  "risks",
  "incidents",
  "audits",
  "reviews",
  "ofi",
  "suppliers",
  "tasks",
] as const;
export type NavSummaryId = (typeof NAV_SUMMARY_IDS)[number];

/**
 * Sidebar items only send counts (`kind: "count"`); `dot` stays in the type
 * for client-side items. `bad` = the badge counts late work, `warn` = due soon.
 */
export type NavBadge = {
  kind: "count" | "dot";
  value?: number;
  tone?: "warn" | "bad";
};

/**
 * One row of the hover card.
 * bad  = late: overdue, expired, lapsed, missing, P1, a bid due today or past.
 * soon = due within the module's window, waiting on someone, or a risk to manage.
 * info = context only, never counted in the badge.
 */
export type NavLineTone = "bad" | "soon" | "info";
export type NavLine = { key: string; label: string; count: number; tone: NavLineTone };

/** `action` when the badge counts late work, `soon` when due soon, else `ok`. */
export type NavItemStatus = "action" | "soon" | "ok";

/** Every field but `id` is optional: no data means label only, never a fake 0%. */
export type NavSummaryItem = {
  /** Equals the frontend's top-level NavItem id. */
  id: NavSummaryId;
  sub?: string;
  /** 0-100 */
  health?: number;
  badge?: NavBadge;
  /** Tasks only: the caller's own tasks due today. */
  progress?: { done: number; total: number };
  /** Set whenever the module has data. */
  status?: NavItemStatus;
  /** Non-zero lines only, in the module's order. */
  lines?: NavLine[];
};

export type NavSummary = { items: NavSummaryItem[]; generatedAt: string };
