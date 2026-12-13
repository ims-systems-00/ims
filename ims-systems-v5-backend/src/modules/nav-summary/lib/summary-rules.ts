/**
 * All sidebar wording and thresholds. Pure: facts in, item out.
 *
 * One rule for every badge: each module lists what it counts as lines, each
 * line is `bad` (late), `soon` (due soon / to manage) or `info` (context).
 * The badge is the sum of bad lines in red; if none, the sum of soon lines in
 * amber; otherwise no badge. Always a number, never a bare dot. The grey line
 * leads with what the badge counts, so the two never disagree.
 */
import type { NavFacts } from "../ports";
import type {
  NavBadge,
  NavItemStatus,
  NavLine,
  NavLineTone,
  NavSummaryId,
  NavSummaryItem,
} from "../types";

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;

/** Rounds down, so 100% always means all of them. */
function percent(part: number, whole: number): number | undefined {
  if (whole <= 0) return undefined;
  return Math.floor((Math.min(Math.max(part, 0), whole) / whole) * 100);
}

const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");

function day(date: Date, now: Date): string {
  const label = `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
  return date.getUTCFullYear() === now.getUTCFullYear()
    ? label
    : `${label} ${date.getUTCFullYear()}`;
}

/** [key, tone, count, singular label, plural label (defaults to singular)] */
type LineDef = [key: string, tone: NavLineTone, count: number, one: string, many?: string];

type Rule = {
  /** False: the module has nothing yet, so show its label only. */
  hasData: boolean;
  lines: LineDef[];
  /** Grey line when there is no badge. Falls back to the info lines. */
  calm?: string;
  health?: number;
  progress?: { done: number; total: number };
};

const openText = (open: number) => (open === 0 ? "None open" : `${open} open`);

const RULES: { [K in NavSummaryId]: (facts: NavFacts[K], now: Date) => Rule } = {
  tender: (f) => ({
    hasData: f.open > 0,
    lines: [
      ["dueNow", "bad", f.dueNow, "bid due today or late", "bids due today or late"],
      ["awaitingSignoff", "soon", f.awaitingSignoff ?? 0, "bid awaiting sign-off", "bids awaiting sign-off"],
      ["dueSoon", "soon", f.dueSoon - f.dueNow, "bid due in 7 days", "bids due in 7 days"],
      ["open", "info", f.open, "open bid", "open bids"],
    ],
    calm: `${plural(f.open, "bid")} in progress`,
    health: percent(f.ready, f.questions),
  }),
  compliance: (f) => {
    const weakest = f.standards
      .filter((s) => s.total > 0)
      .sort((a, b) => a.sustained / a.total - b.sustained / b.total)[0];
    const health = weakest && percent(weakest.sustained, weakest.total);
    return {
      hasData: Boolean(weakest) || f.lapsed + f.atRisk > 0,
      lines: [
        ["lapsed", "bad", f.lapsed, "clause lapsed", "clauses lapsed"],
        ["atRisk", "soon", f.atRisk, "clause at risk", "clauses at risk"],
        ["inPlace", "info", f.inPlace, "in place"],
      ],
      calm: weakest ? `${weakest.name} · ${health}% sustained` : undefined,
      health,
    };
  },
  documents: (f) => ({
    hasData: f.withReviewDate > 0,
    lines: [
      ["reviewsOverdue", "bad", f.pastReview, "review overdue", "reviews overdue"],
      ["reviewsDueSoon", "soon", f.reviewDueSoon, "review due in 30 days", "reviews due in 30 days"],
    ],
    calm: "All within review",
    health: percent(f.withReviewDate - f.pastReview, f.withReviewDate),
  }),
  inventory: (f) => ({
    hasData: f.active > 0,
    lines: [
      ["overdueChecks", "bad", f.overdueChecks, "check overdue", "checks overdue"],
      ["quarantined", "soon", f.quarantined, "quarantined"],
      ["dueSoon", "soon", f.dueSoon, "check due soon", "checks due soon"],
    ],
    calm: "No checks overdue",
    health: percent(f.active - f.withOverdue, f.active),
  }),
  training: (f) => {
    const health = percent(f.inDate, f.required);
    return {
      hasData: f.required > 0,
      lines: [
        ["expired", "bad", f.expired, "expired"],
        ["dueSoon", "soon", f.dueSoon, "expiring soon"],
        ["missing", "info", f.missing, "not yet trained"],
      ],
      calm: `${health}% in date`,
      health,
    };
  },
  risks: (f) => ({
    hasData: f.total > 0,
    lines: [
      ["reviewOverdue", "bad", f.pastReview, "review overdue", "reviews overdue"],
      ["high", "soon", f.high, "high"],
      ["open", "info", f.open, "open"],
      ["escalated", "info", f.escalated ?? 0, "escalated"],
    ],
    calm: openText(f.open),
    health: percent(f.withReviewDate - f.pastReview, f.withReviewDate),
  }),
  incidents: (f) => ({
    hasData: f.total > 0,
    lines: [
      ["p1Open", "bad", f.p1, "P1 open"],
      ["notInvestigated", "soon", f.notInvestigated, "not investigated"],
      ["open", "info", f.open, "open"],
      ["escalated", "info", f.escalated, "escalated"],
    ],
    calm: openText(f.open),
  }),
  audits: (f, now) => ({
    hasData: f.completed + f.overdue + f.needsDate + f.upcoming > 0,
    lines: [
      ["overdue", "bad", f.overdue, "audit overdue", "audits overdue"],
      ["needsDate", "soon", f.needsDate, "needs a date", "need a date"],
      ["scheduled", "info", f.upcoming, "scheduled"],
    ],
    calm: f.next ? `Next ${day(f.next, now)}` : undefined,
    // Audits with no date count against health (L9): "6 need a date" next to
    // 100% health read as all fine.
    health: percent(f.completed, f.completed + f.overdue + f.needsDate),
  }),
  reviews: (f, now) => ({
    hasData: f.overdue + f.needsDate + f.upcoming > 0 || f.next !== null,
    lines: [
      ["overdue", "bad", f.overdue, "review overdue", "reviews overdue"],
      ["needsDate", "soon", f.needsDate, "needs a date", "need a date"],
      ["upcoming", "info", f.upcoming, "upcoming"],
    ],
    calm: f.next ? `Next due ${day(f.next, now)}` : undefined,
  }),
  ofi: (f) => ({
    hasData: f.total > 0,
    lines: [
      // An OFI nobody owns will not get done (L31).
      ["unowned", "bad", f.unowned ?? 0, "without an owner"],
      ["stale", "soon", f.stale ?? 0, "stalled", "stalled"],
      ["open", "info", f.open, "open"],
    ],
    calm: openText(f.open),
  }),
  suppliers: (f) => ({
    hasData: f.live > 0,
    lines: [
      ["docsExpired", "bad", f.docsExpired, "document expired", "documents expired"],
      ["docsMissing", "bad", f.docsMissing, "document missing", "documents missing"],
      ["evalsOverdue", "bad", f.evaluationsOverdue, "evaluation overdue", "evaluations overdue"],
      ["docsExpiring", "soon", f.docsSoon, "document expiring soon", "documents expiring soon"],
    ],
    calm: `${f.approved} of ${f.live} approved`,
    health: percent(f.approved, f.live),
  }),
  tasks: (f) => ({
    // Always shown: the day's progress is useful even when nothing is due.
    hasData: true,
    lines: [
      ["overdue", "bad", f.overdue, "overdue"],
      ["dueThisWeek", "soon", f.dueThisWeek - f.overdue, "due this week"],
    ],
    calm: "Nothing due this week",
    progress: { done: f.todayDone, total: f.todayTotal },
  }),
};

const BADGE_TONE = { bad: "bad", soon: "warn" } as const;
const STATUS: Record<"bad" | "soon", NavItemStatus> = { bad: "action", soon: "soon" };

const text = (line: NavLine) => `${line.count} ${line.label}`;

export function summarise<K extends NavSummaryId>(
  id: K,
  facts: NavFacts[K],
  now: Date
): NavSummaryItem {
  const rule = RULES[id](facts, now);
  if (!rule.hasData) return { id };

  const lines: NavLine[] = rule.lines
    .map(([key, tone, raw, one, many = one]) => {
      const count = Math.max(0, Math.floor(raw) || 0);
      return { key, tone, count, label: count === 1 ? one : many };
    })
    .filter((line) => line.count > 0);

  const sum = (tone: NavLineTone) =>
    lines.filter((l) => l.tone === tone).reduce((n, l) => n + l.count, 0);
  const bad = sum("bad");
  const soon = sum("soon");
  const tone = bad > 0 ? "bad" : soon > 0 ? "soon" : null;
  const badge: NavBadge | undefined = tone
    ? { kind: "count", value: tone === "bad" ? bad : soon, tone: BADGE_TONE[tone] }
    : undefined;

  // What the badge counts first, then one piece of context.
  const sub = tone
    ? [...lines.filter((l) => l.tone === tone), ...lines.filter((l) => l.tone !== tone)]
        .slice(0, 2)
        .map(text)
        .join(" · ")
    : (rule.calm ?? (lines.slice(0, 2).map(text).join(" · ") || undefined));

  return {
    id,
    ...(sub !== undefined ? { sub } : {}),
    ...(rule.health !== undefined ? { health: rule.health } : {}),
    ...(badge ? { badge } : {}),
    ...(rule.progress ? { progress: rule.progress } : {}),
    status: tone ? STATUS[tone] : "ok",
    lines,
  };
}
