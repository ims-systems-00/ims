import { StatusBadge } from "@/shared/components/status-badge";
import { useRelyableForecastQuery } from "../hooks/use-relyable";
import { Gauge } from "./relyable-gauge";
import { ModuleRows } from "./relyable-module-rows";
import { PanelChrome } from "./relyable-panel-chrome";
import { RelyableBandBadge } from "./relyable-band-badge";

/** The rating on a coming day if nothing changes. */
export function RelyableForecastPanel({ day }: { day: string }) {
  const query = useRelyableForecastQuery();
  const point = query.data?.points.find((p) => p.day === day);

  if (!point) {
    return (
      <PanelChrome live={false} forecast>
        <p
          className="px-5 py-8 text-sm text-muted-foreground sm:px-6"
          role={query.isError ? "alert" : "status"}
        >
          {query.isLoading
            ? "Working out the forecast…"
            : query.isError
              ? "Unable to load the forecast."
              : "The forecast does not reach this date."}
        </p>
      </PanelChrome>
    );
  }

  return (
    <PanelChrome live={false} forecast subtitle="If nothing changes">
      <div className="grid gap-0 lg:grid-cols-[16.5rem_minmax(0,1fr)]">
        <div className="flex flex-col items-center px-5 py-6 text-center sm:px-6">
          <Gauge rating={point.score} band={point.band} />
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            <RelyableBandBadge band={point.band} name={point.bandName} />
            <StatusBadge tone="neutral">Tier {point.tier}</StatusBadge>
          </div>
          <p className="mt-3 text-[0.75rem] text-muted-foreground">
            Today {query.data!.baseline.score} · {point.verifiedRatio}% verified
          </p>
          {point.capReasons.map((reason) => (
            <p
              key={reason}
              className="mt-3 w-full rounded-lg border border-destructive/20 bg-destructive/8 px-3 py-2 text-left text-[0.75rem] leading-snug text-destructive"
            >
              Capped: {reason}
            </p>
          ))}
        </div>
        <div className="px-5 py-6 sm:px-6">
          <h3 className="text-[0.75rem] font-semibold text-muted-foreground">
            What each module would contribute
          </h3>
          <ModuleRows
            className="mt-5 space-y-3.5"
            modules={point.modules}
            compareTo={query.data!.baseline.modules}
          />
        </div>
      </div>
    </PanelChrome>
  );
}
