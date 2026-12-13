import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/shared/lib/utils";
import {
  itemNote,
  itemProgress,
  moduleLabel,
  moduleSummary,
} from "../lib/module-label";
import type { RelyableModuleContributionItem } from "../types";

type ModuleRow = {
  id: string;
  points: number;
  max: number;
  share?: number;
  /** When present, the row opens to show what it is scored on. */
  items?: RelyableModuleContributionItem[];
};

function moduleBarClass(mod: ModuleRow): string {
  if (mod.max <= 0) return "bg-border";
  const ratio = mod.points / mod.max;
  if (ratio >= 0.95) return "bg-success";
  if (ratio >= 0.7) return "bg-primary";
  return "bg-warning";
}

/** Items worth listing: in scope for this organisation. */
function shownItems(mod: ModuleRow): RelyableModuleContributionItem[] {
  return (mod.items ?? []).filter((item) => item.state !== "na");
}

type ModuleRowsProps = {
  modules: ModuleRow[];
  /** Today's contributions: adds a delta and a marker to each bar. */
  compareTo?: ModuleRow[];
  className?: string;
  /** Short deltas, for narrow columns. */
  compact?: boolean;
};

export function ModuleRows({
  modules,
  compareTo,
  className,
  compact = false,
}: ModuleRowsProps) {
  const [open, setOpen] = useState<string | null>(null);
  // A row with in-scope items stays listed even at 0 / 0, so "Incident
  // management" is visible (and explained) before any incident is recorded.
  const rows = modules.filter(
    (m) => m.max > 0 || m.id === "registry" || shownItems(m).length > 0
  );
  return (
    <ul className={className ?? "space-y-3.5"}>
      {rows.map((mod) => {
        const pct = mod.max > 0 ? Math.round((mod.points / mod.max) * 100) : 0;
        const today = compareTo?.find((m) => m.id === mod.id);
        const delta = today ? mod.points - today.points : 0;
        const items = shownItems(mod);
        const expandable = items.length > 0;
        const isOpen = expandable && open === mod.id;
        const panelId = `relyable-module-${mod.id}`;

        const heading = (
          <>
            <span className="flex min-w-0 items-center gap-1">
              <span className="truncate text-[0.8125rem] font-medium text-foreground">
                {moduleLabel(mod.id)}
              </span>
              {expandable ? (
                <ChevronDown
                  className={cn(
                    "size-3.5 shrink-0 text-muted-foreground/60 transition-transform duration-200 motion-reduce:transition-none",
                    isOpen && "rotate-180"
                  )}
                  aria-hidden
                />
              ) : null}
            </span>
            <span className="shrink-0 text-[0.75rem] tabular-nums text-muted-foreground">
              {mod.max > 0 || !expandable ? (
                <>
                  <span className="font-semibold text-foreground">{mod.points}</span>
                  <span className="text-muted-foreground/50"> / {mod.max}</span>
                  {mod.share !== undefined ? (
                    <span className="ml-1.5 text-muted-foreground/45">
                      ({mod.share}%)
                    </span>
                  ) : null}
                </>
              ) : (
                <span className="text-muted-foreground/70">Not scored yet</span>
              )}
              {delta !== 0 ? (
                <span
                  className={cn(
                    "ml-1.5 font-semibold",
                    delta > 0 ? "text-success" : "text-destructive"
                  )}
                >
                  {delta > 0 ? "+" : ""}
                  {delta}
                  <span className={compact ? "sr-only" : undefined}> vs today</span>
                </span>
              ) : null}
            </span>
          </>
        );

        return (
          <li key={mod.id} className="space-y-1.5">
            {expandable ? (
              <button
                type="button"
                onClick={() => setOpen(isOpen ? null : mod.id)}
                aria-expanded={isOpen}
                aria-controls={panelId}
                className="-mx-1 flex w-[calc(100%+0.5rem)] items-baseline justify-between gap-3 rounded-md px-1 text-left outline-none hover:bg-surface-muted/60 focus-visible:ring-2 focus-visible:ring-ring"
              >
                {heading}
              </button>
            ) : (
              <div className="flex items-baseline justify-between gap-3">{heading}</div>
            )}
            <div className="relative h-2 overflow-hidden rounded-full bg-surface-muted ring-1 ring-inset ring-border-subtle">
              <div
                className={cn(
                  "h-full rounded-full transition-all duration-700 ease-out motion-reduce:transition-none",
                  moduleBarClass(mod)
                )}
                style={{ width: `${pct}%` }}
              />
              {today && today.max > 0 ? (
                <span
                  className="absolute inset-y-0 w-0.5 bg-foreground/60"
                  style={{
                    left: `${Math.min(99, (today.points / today.max) * 100)}%`,
                  }}
                  title={`Today: ${today.points}`}
                />
              ) : null}
            </div>
            {isOpen ? (
              <ModuleItems id={panelId} moduleId={mod.id} items={items} />
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

function ModuleItems({
  id,
  moduleId,
  items,
}: {
  id: string;
  moduleId: string;
  items: RelyableModuleContributionItem[];
}) {
  const summary = moduleSummary(moduleId);
  // Scored items first, then optional ones, then what iMS can't record yet.
  const ordered = [...items].sort(
    (a, b) =>
      Number(b.available) - Number(a.available) ||
      Number(b.max > 0) - Number(a.max > 0)
  );
  return (
    <div id={id} className="pt-1">
      {summary ? (
        <p className="text-[0.75rem] leading-relaxed text-muted-foreground">{summary}</p>
      ) : null}
      <ul className="mt-2 divide-y divide-border-subtle rounded-lg bg-surface-muted/40 px-3 ring-1 ring-inset ring-border-subtle">
        {ordered.map((item) => {
          const note = itemNote(item) ?? itemProgress(item);
          return (
            <li
              key={item.type}
              className="flex items-baseline justify-between gap-3 py-2 text-[0.75rem]"
            >
              <span className="min-w-0">
                <span
                  className={cn(
                    "font-medium",
                    item.available ? "text-foreground" : "text-muted-foreground"
                  )}
                >
                  {item.label}
                </span>
                {note ? (
                  <span className="block text-[0.6875rem] text-muted-foreground/80">
                    {note}
                  </span>
                ) : null}
              </span>
              {item.max > 0 ? (
                <span className="shrink-0 tabular-nums text-muted-foreground">
                  <span className="font-semibold text-foreground">
                    {Math.round(item.points)}
                  </span>
                  <span className="text-muted-foreground/50"> / {Math.round(item.max)}</span>
                </span>
              ) : (
                <span className="shrink-0 text-muted-foreground/50">—</span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
