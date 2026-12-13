import { cn } from "@/shared/lib/utils";
import type { OfiDisplayStatus, OfiStats } from "../types";
import { AnimatedValue } from "@/shared/celebrate";

type StatTone = "neutral" | "info" | "warning" | "success";

type StatCardDef = {
  key: keyof OfiStats;
  label: string;
  tone: StatTone;
  filterStatus?: OfiDisplayStatus | null;
};

const STAT_CARDS: StatCardDef[] = [
  { key: "total", label: "Total", tone: "neutral", filterStatus: null },
  {
    key: "pending",
    label: "Pending",
    tone: "warning",
    filterStatus: "Pending",
  },
  {
    key: "inProgress",
    label: "In progress",
    tone: "info",
    filterStatus: "In Progress",
  },
  {
    key: "implemented",
    label: "Implemented",
    tone: "success",
    filterStatus: "Implemented",
  },
];

const toneClass: Record<StatTone, string> = {
  neutral: "border-border bg-surface text-foreground",
  info: "border-info/25 bg-info/10 text-info",
  warning: "border-warning/30 bg-warning/15 text-warning-foreground",
  success: "border-success/25 bg-success/10 text-success",
};

const valueClass: Record<StatTone, string> = {
  neutral: "text-foreground",
  info: "text-info",
  warning: "text-warning-foreground",
  success: "text-success",
};

type OfiStatsCardsProps = {
  stats: OfiStats;
  activeStatus?: string;
  onSelectStatus?: (status: OfiDisplayStatus | "") => void;
};

export function OfiStatsCards({
  stats,
  activeStatus = "",
  onSelectStatus,
}: OfiStatsCardsProps) {
  return (
    <div
      className="grid grid-cols-2 gap-3 sm:grid-cols-4"
      role="group"
      aria-label="OFI summary"
    >
      {STAT_CARDS.map((card) => {
        const isActive =
          card.filterStatus === null
            ? !activeStatus
            : activeStatus === card.filterStatus;
        const interactive = Boolean(onSelectStatus);

        return (
          <button
            key={card.key}
            data-metric={`ofi.${card.key}`}
            data-value={stats[card.key]}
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
              if (!onSelectStatus) return;
              if (!card.filterStatus) {
                onSelectStatus("");
                return;
              }
              onSelectStatus(
                activeStatus === card.filterStatus ? "" : card.filterStatus
              );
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
              <AnimatedValue value={stats[card.key]} />
            </p>
          </button>
        );
      })}
    </div>
  );
}
