import { isApiClientError } from "@/shared/lib/http/errors";
import { StatusBadge } from "@/shared/components/status-badge";
import {
  useRelyableDashboardQuery,
  useRelyableSnapshotQuery,
} from "../hooks/use-relyable";
import { Gauge } from "./relyable-gauge";
import { ModuleRows } from "./relyable-module-rows";
import { PanelChrome } from "./relyable-panel-chrome";
import { RelyableBandBadge } from "./relyable-band-badge";

/** Read-only rating as recorded on or before a past date. */
export function RelyablePastPanel({ asOf }: { asOf: string }) {
  const query = useRelyableSnapshotQuery(asOf);
  const today = useRelyableDashboardQuery().data;
  const data = query.data;

  if (!data) {
    return (
      <PanelChrome live={false}>
        <p
          className="px-5 py-8 text-sm text-muted-foreground sm:px-6"
          role={query.isError ? "alert" : "status"}
        >
          {query.isLoading
            ? "Loading the rating for this date…"
            : query.isError
              ? isApiClientError(query.error)
                ? query.error.message
                : "Unable to load the rating for this date."
              : "No rating recorded yet on this date."}
        </p>
      </PanelChrome>
    );
  }

  const recorded = new Date(data.recordedAt).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });

  return (
    <PanelChrome subtitle={`Standard v${data.modelVersion}`} live={false}>
      <div
        className="grid gap-0 lg:grid-cols-[16.5rem_minmax(0,1fr)]"
        aria-busy={query.isPlaceholderData}
      >
        <div className="flex flex-col items-center px-5 py-6 text-center sm:px-6">
          <Gauge rating={data.score} band={data.band} />
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            <RelyableBandBadge band={data.band} name={data.bandName} />
            <StatusBadge tone="neutral">Tier {data.tier}</StatusBadge>
          </div>
          <p className="mt-3 text-[0.75rem] text-muted-foreground">
            Recorded {recorded} · {data.verifiedRatio}% verified
          </p>
          {data.caps.map((cap) => (
            <p
              key={cap.reason}
              className="mt-3 w-full rounded-lg border border-destructive/20 bg-destructive/8 px-3 py-2 text-left text-[0.75rem] leading-snug text-destructive"
            >
              {cap.limit != null ? `Capped at ${cap.limit}: ` : ""}
              {cap.reason}
            </p>
          ))}
        </div>
        <div className="px-5 py-6 sm:px-6">
          <h3 className="text-[0.75rem] font-semibold text-muted-foreground">
            What each module contributed
          </h3>
          <ModuleRows
            className="mt-5 space-y-3.5"
            modules={data.modules}
            compareTo={today?.modules}
          />
          {data.contributionsEstimated ? (
            <p className="mt-4 text-[0.75rem] text-muted-foreground">
              Contributions estimated using your current scope.
            </p>
          ) : null}
        </div>
      </div>
    </PanelChrome>
  );
}
