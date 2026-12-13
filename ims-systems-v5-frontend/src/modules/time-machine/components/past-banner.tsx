import { History, Telescope } from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import {
  useRelyableDashboardQuery,
  useRelyableForecastQuery,
  useRelyableSnapshotQuery,
} from "@/modules/relyable";
import { formatDay } from "../lib/timeline";
import { useTimeMachineStore } from "../store/time-machine-store";

/** Says, on the page itself, that a past or forecast date is being shown. */
export function PastBanner() {
  const day = useTimeMachineStore((s) => s.day);
  const future = useTimeMachineStore((s) => s.future);
  if (future) return <ForecastBanner day={future} />;
  return day ? <RecordedBanner day={day} /> : null;
}

function RecordedBanner({ day }: { day: string }) {
  const setDay = useTimeMachineStore((s) => s.setDay);
  const snapshot = useRelyableSnapshotQuery(day).data;
  const today = useRelyableDashboardQuery().data;

  return (
    <div
      className="flex flex-wrap items-center gap-3 rounded-lg border border-info/30 bg-info/10 px-4 py-3 text-[0.8125rem] text-foreground"
      role="status"
    >
      <History className="size-4 shrink-0 text-info" aria-hidden />
      <p className="min-w-0 flex-1">
        Viewing <strong>{formatDay(day)}</strong> · read only
        {snapshot && today
          ? ` · Rating then ${snapshot.score}, today ${Math.round(today.rating)}`
          : ""}
      </p>
      <Button type="button" size="sm" onClick={() => setDay(null)}>
        Back to today
      </Button>
    </div>
  );
}

function ForecastBanner({ day }: { day: string }) {
  const setDay = useTimeMachineStore((s) => s.setDay);
  const prevent = useTimeMachineStore((s) => s.prevent);
  const forecast = useRelyableForecastQuery().data;
  const point = forecast?.points.find((p) => p.day === day);
  const drops = point && forecast ? point.score < forecast.baseline.score : false;

  return (
    <div
      className="flex flex-wrap items-center gap-3 rounded-lg border border-dashed border-info/60 bg-info/10 px-4 py-3 text-[0.8125rem] text-foreground"
      role="status"
    >
      <Telescope className="size-4 shrink-0 text-info" aria-hidden />
      <p className="min-w-0 flex-1">
        Forecast for <strong>{formatDay(day)}</strong>
        {point && forecast
          ? ` · rating ${forecast.baseline.score} → ${point.score} if nothing changes`
          : ""}
      </p>
      {drops ? (
        <Button type="button" size="sm" variant="outline" onClick={prevent}>
          Prevent this
        </Button>
      ) : null}
      <Button type="button" size="sm" onClick={() => setDay(null)}>
        Back to today
      </Button>
    </div>
  );
}
