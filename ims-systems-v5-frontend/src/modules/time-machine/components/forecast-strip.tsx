import { ModuleRows, type RelyableForecast, type RelyableForecastPoint } from "@/modules/relyable";
import { AnimatedNumber } from "@/shared/celebrate";

/** Rating and contributions on a forecast day, against today. */
export function ForecastStrip({
  forecast,
  point,
  liveRating,
}: {
  forecast: RelyableForecast;
  point: RelyableForecastPoint;
  liveRating: number | undefined;
}) {
  const { baseline } = forecast;
  const change = point.score - baseline.score;
  return (
    <div className="grid gap-x-6 gap-y-3 lg:grid-cols-[13rem_minmax(0,1fr)]">
      <div>
        <p className="text-[0.75rem] font-semibold text-muted-foreground">
          Forecast rating
        </p>
        <p className="mt-1 flex items-baseline gap-2">
          <AnimatedNumber
            value={point.score}
            className="text-3xl font-semibold tabular-nums text-info"
          />
          <span className="text-sm font-semibold text-foreground">
            Band {point.band}
          </span>
        </p>
        <p className="text-[0.75rem] text-muted-foreground">
          {change === 0
            ? `No change from today (${baseline.score})`
            : `Today ${baseline.score} → ${point.score} (${change > 0 ? "+" : ""}${change}) if nothing changes`}
        </p>
        {liveRating !== undefined && Math.round(liveRating) !== baseline.score ? (
          <p className="mt-1 text-[0.75rem] text-muted-foreground">
            Re-scored from current evidence. The last saved rating is{" "}
            {Math.round(liveRating)}.
          </p>
        ) : null}
        {point.capped ? (
          <p className="mt-1 text-[0.75rem] leading-snug text-destructive">
            Capped: {point.capReasons.join("; ")}
          </p>
        ) : null}
      </div>
      <div>
        <p className="text-[0.75rem] font-semibold text-muted-foreground">
          Contributions · change vs today
        </p>
        <ModuleRows
          compact
          className="mt-1.5 grid gap-x-5 gap-y-2 sm:grid-cols-2 xl:grid-cols-4"
          modules={point.modules.map(({ id, points, max }) => ({ id, points, max }))}
          compareTo={baseline.modules}
        />
      </div>
    </div>
  );
}
