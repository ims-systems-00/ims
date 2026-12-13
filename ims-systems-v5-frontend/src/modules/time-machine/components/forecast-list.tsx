import { useEffect, useRef } from "react";
import { ArrowUpRight, ShieldCheck } from "lucide-react";
import { Link } from "react-router-dom";
import { cn } from "@/shared/lib/utils";
import type { ForecastRow } from "../lib/forecast";
import { formatDay } from "../lib/timeline";

/** Everything coming up, with what each one costs. Reached ones light up. */
export function ForecastList({ rows }: { rows: ForecastRow[] }) {
  const listRef = useRef<HTMLUListElement>(null);
  const hits = rows.filter((r) => r.hit).length;

  // Keep the latest reached event in view while dragging.
  useEffect(() => {
    const list = listRef.current;
    const card = list?.children[Math.max(0, hits - 1)] as HTMLElement | undefined;
    if (list && card) list.scrollLeft = card.offsetLeft - list.clientWidth / 2;
  }, [hits]);

  return (
    <section aria-label="Forecast events">
      <h3 className="text-[0.75rem] font-semibold text-muted-foreground">
        Forecast · if nothing changes
      </h3>
      {rows.length === 0 ? (
        <p className="mt-1 text-[0.75rem] text-muted-foreground">
          Nothing falls due in the next 90 days.
        </p>
      ) : (
        <ul ref={listRef} className="tm-cards">
          {rows.map((row) => (
            <li key={row.id} className="tm-card" data-hit={row.hit}>
              <b className="text-[0.75rem] text-info">{formatDay(row.day, "short")}</b>
              {row.href ? (
                <Link to={row.href} className="tm-card-title hover:underline">
                  {row.title}
                </Link>
              ) : (
                <span className="tm-card-title">{row.title}</span>
              )}
              <ImpactText row={row} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ImpactText({ row }: { row: ForecastRow }) {
  if (row.impact === null) {
    return <em className="text-muted-foreground">Scheduled date</em>;
  }
  const points = row.hit ? row.impactNow : row.impact;
  if (points <= 0) return <em className="text-muted-foreground">No rating change</em>;
  return (
    <em className={row.hit ? "text-destructive" : "text-muted-foreground"}>
      −{points} {points === 1 ? "point" : "points"}
    </em>
  );
}

const MAX_STEPS = 6;

/** Today's view of the forecast: the actions that stop the drop. */
export function PreventList({ steps, drop }: { steps: ForecastRow[]; drop: number }) {
  if (steps.length === 0) {
    return (
      <p className="text-[0.8125rem] text-muted-foreground" role="status">
        Nothing to prevent: no points are due to be lost in the next 90 days.
      </p>
    );
  }
  return (
    <section aria-label="Prevent the forecast drop">
      <h3 className="flex items-center gap-1.5 text-[0.8125rem] font-semibold text-foreground">
        <ShieldCheck className="size-4 text-success" aria-hidden />
        {steps.length} {steps.length === 1 ? "item stops" : "items stop"} the forecast
        drop of {drop} {drop === 1 ? "point" : "points"}
      </h3>
      <ol className="mt-2 grid gap-2 md:grid-cols-2 xl:grid-cols-3">
        {steps.slice(0, MAX_STEPS).map((step, index) => {
          const body = (
            <>
              <span className="tm-step-number">{index + 1}</span>
              <span className="min-w-0 flex-1">
                <span className="block font-medium leading-snug text-foreground">
                  {step.title}
                </span>
                <span className="text-muted-foreground">
                  Act before {formatDay(step.day, "short")}
                </span>
              </span>
              <span className="font-semibold tabular-nums text-success">
                saves {step.impact}
              </span>
              {step.href ? <ArrowUpRight className="size-3.5 shrink-0" aria-hidden /> : null}
            </>
          );
          const className = "tm-step text-[0.75rem]";
          return (
            <li key={step.id} style={{ animationDelay: `${index * 50}ms` }}>
              {step.href ? (
                <Link to={step.href} className={cn(className, "hover:bg-accent")}>
                  {body}
                </Link>
              ) : (
                <span className={className}>{body}</span>
              )}
            </li>
          );
        })}
      </ol>
      {steps.length > MAX_STEPS ? (
        <p className="mt-1.5 text-[0.75rem] text-muted-foreground">
          And {steps.length - MAX_STEPS} smaller ones.
        </p>
      ) : null}
    </section>
  );
}
