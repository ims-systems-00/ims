import { useEffect, useState, type CSSProperties } from "react";
import { ArrowRight } from "lucide-react";
import { AnimatedNumber, StatusSwap } from "@/shared/celebrate";
import { cn } from "@/shared/lib/utils";
import { HEALTH_LABELS, HEALTH_TEXT_CLASS } from "../../lib/health";
import type { ClauseChange, ReadinessChange } from "../../lib/issue-copy";

/** "ISO 45001  84% → 86%  +2" with the gain growing into the bar. */
export function ReadinessGain({ change }: { change: ReadinessChange }) {
  const [shown, setShown] = useState(change.from);
  useEffect(() => {
    const timer = window.setTimeout(() => setShown(change.to), 450);
    return () => window.clearTimeout(timer);
  }, [change.to]);
  const delta = change.to - change.from;
  const clauseDelta =
    change.compliantFrom !== null && change.compliantTo !== null ? change.compliantTo - change.compliantFrom : 0;
  const low = Math.min(change.from, change.to);

  return (
    <li className="space-y-1.5">
      <div className="flex items-baseline gap-2">
        <span className="text-sm font-medium text-foreground">{change.standard}</span>
        <span className="ml-auto flex items-baseline gap-1.5 tabular-nums">
          {delta !== 0 ? (
            <>
              <span className="text-xs text-muted-foreground">{change.from}%</span>
              <ArrowRight className="size-3 self-center text-muted-foreground" aria-hidden />
              <span className="sr-only">to</span>
            </>
          ) : null}
          <AnimatedNumber
            value={shown}
            format={(v) => `${Math.round(v)}%`}
            className="text-lg font-semibold tracking-tight text-foreground"
          />
          {delta > 0 ? (
            <span className="rounded-md bg-success/12 px-1.5 py-0.5 text-[0.6875rem] font-semibold text-success">
              +{delta}
            </span>
          ) : null}
        </span>
      </div>
      <div className="acx-gain-track" aria-hidden>
        <span className="acx-gain-base" style={{ width: `${low}%` }} />
        {delta > 0 ? (
          <span className="acx-gain-delta" style={{ left: `${low}%`, width: `${delta}%` } as CSSProperties} />
        ) : null}
      </div>
      {change.total !== null && change.compliantTo !== null ? (
        <p className="text-[0.6875rem] text-muted-foreground">
          {change.compliantTo} of {change.total} clauses compliant
          {clauseDelta > 0 ? <span className="font-medium text-success"> (+{clauseDelta})</span> : null}
        </p>
      ) : null}
    </li>
  );
}

/** "7.2 Competence  Lapsed → Sustained" */
export function ClauseChangeLine({ change }: { change: ClauseChange }) {
  const moved = change.from !== change.to;
  return (
    <li className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-border-subtle px-3 py-2 text-xs">
      <span className="min-w-0 flex-1 text-foreground">
        <span className="font-medium">{change.clause}</span> {change.title}
        <span className="text-muted-foreground"> · {change.standard}</span>
      </span>
      <span className="flex items-center gap-1.5">
        {moved ? (
          <>
            <span className={cn("line-through decoration-1 opacity-70", HEALTH_TEXT_CLASS[change.from])}>
              {HEALTH_LABELS[change.from]}
            </span>
            <ArrowRight className="size-3 text-muted-foreground" aria-hidden />
          </>
        ) : null}
        <StatusSwap value={change.to} className={cn("font-semibold", HEALTH_TEXT_CLASS[change.to])}>
          {HEALTH_LABELS[change.to]}
        </StatusSwap>
      </span>
    </li>
  );
}
