import { cn } from "@/shared/lib/utils";
import { AnimatedValue } from "@/shared/celebrate";
import type { ScheduleFilter, ScheduleStats } from "@/shared/lib/schedule-state";

type StatTone = "neutral" | "info" | "warning" | "danger" | "success";

/** "" = no filter, "Scheduled"/"Completed" = status, else a schedule state. */
export type ScheduleCardSelection = "" | "Scheduled" | "Completed" | ScheduleFilter;

type StatCardDef = {
  key: keyof ScheduleStats;
  label: string;
  tone: StatTone;
  select: ScheduleCardSelection;
  /** Hide the card while its count is 0. */
  hideWhenZero?: boolean;
};

/**
 * Scheduled = Upcoming + Overdue + Needs a date, so the cards always add up.
 */
const STAT_CARDS: StatCardDef[] = [
  { key: "total", label: "Total", tone: "neutral", select: "" },
  { key: "scheduled", label: "Scheduled", tone: "info", select: "Scheduled" },
  { key: "upcoming", label: "Upcoming", tone: "info", select: "upcoming" },
  { key: "overdue", label: "Overdue", tone: "danger", select: "overdue" },
  {
    key: "needsDate",
    label: "Needs a date",
    tone: "warning",
    select: "needs-date",
    hideWhenZero: true,
  },
  { key: "completed", label: "Completed", tone: "success", select: "Completed" },
];

const toneClass: Record<StatTone, string> = {
  neutral: "border-border bg-surface text-foreground",
  info: "border-info/25 bg-info/10 text-info",
  warning: "border-warning/30 bg-warning/15 text-warning-foreground",
  danger: "border-destructive/25 bg-destructive/10 text-destructive",
  success: "border-success/25 bg-success/10 text-success",
};

const valueClass: Record<StatTone, string> = {
  neutral: "text-foreground",
  info: "text-info",
  warning: "text-warning-foreground",
  danger: "text-destructive",
  success: "text-success",
};

type ScheduleStatsCardsProps = {
  stats: ScheduleStats;
  label: string;
  active?: ScheduleCardSelection;
  onSelect?: (next: ScheduleCardSelection) => void;
  /** `data-metric` prefix ("audits", "reviews") for N2 highlights. */
  metricPrefix?: string;
};

export function ScheduleStatsCards({
  stats,
  label,
  active = "",
  onSelect,
  metricPrefix,
}: ScheduleStatsCardsProps) {
  const cards = STAT_CARDS.filter(
    (card) => !card.hideWhenZero || (stats[card.key] ?? 0) > 0
  );
  const interactive = Boolean(onSelect);

  return (
    <div
      className={cn(
        "grid grid-cols-2 gap-3 sm:grid-cols-3",
        cards.length === 6 ? "lg:grid-cols-6" : "lg:grid-cols-5"
      )}
      role="group"
      aria-label={label}
    >
      {cards.map((card) => {
        const isActive = active === card.select;
        return (
          <button
            key={card.key}
            data-metric={metricPrefix ? `${metricPrefix}.${card.key}` : undefined}
            data-value={metricPrefix ? (stats[card.key] ?? 0) : undefined}
            type="button"
            disabled={!interactive}
            aria-pressed={interactive ? isActive : undefined}
            className={cn(
              "rounded-md border px-3.5 py-3 text-left transition-[box-shadow,border-color,background-color]",
              toneClass[card.tone],
              interactive &&
                "cursor-pointer hover:shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40",
              interactive && isActive && "ring-2 ring-ring/35",
              !interactive && "cursor-default"
            )}
            onClick={() => {
              if (!onSelect) return;
              onSelect(isActive || card.select === "" ? "" : card.select);
            }}
          >
            <p className="text-[0.6875rem] font-medium uppercase tracking-[0.06em] opacity-80">
              {card.label}
            </p>
            <p
              className={cn(
                "mt-1.5 text-2xl font-semibold tabular-nums tracking-tight",
                valueClass[card.tone]
              )}
            >
              <AnimatedValue value={stats[card.key] ?? 0} />
            </p>
          </button>
        );
      })}
    </div>
  );
}
