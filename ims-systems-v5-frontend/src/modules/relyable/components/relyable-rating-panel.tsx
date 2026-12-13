import { Link } from "react-router-dom";
import {
  RefreshCw,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import toast from "react-hot-toast";
import { Button } from "@/shared/components/ui/button";
import { StatusBadge } from "@/shared/components/status-badge";
import { isApiClientError } from "@/shared/lib/http/errors";
import { cn } from "@/shared/lib/utils";
import {
  useRelyableDashboardQuery,
  useSyncRelyableMutation,
} from "../hooks/use-relyable";
import { familyLabel, sizeBandLabel } from "../lib/scope-labels";
import { Gauge } from "./relyable-gauge";
import { ModuleRows } from "./relyable-module-rows";
import { PanelChrome } from "./relyable-panel-chrome";
import { RelyableBandBadge } from "./relyable-band-badge";
import { RelyableSparkline } from "./relyable-sparkline";
import { RelyableForecastPanel } from "./relyable-forecast-panel";
import { RelyablePastPanel } from "./relyable-past-panel";
import { RelyableRaisePlan } from "./relyable-raise-plan";

function formatComputed(iso: string): string {
  try {
    return new Date(iso).toLocaleString(undefined, {
      hour: "2-digit",
      minute: "2-digit",
      day: "numeric",
      month: "short",
    });
  } catch {
    return iso;
  }
}

type RelyableRatingPanelProps = {
  /** A read-only past date. */
  asOf?: string | null;
  /** A coming date, shown as a forecast. */
  forecastFor?: string | null;
};

export function RelyableRatingPanel({
  asOf = null,
  forecastFor = null,
}: RelyableRatingPanelProps) {
  if (forecastFor) return <RelyableForecastPanel day={forecastFor} />;
  return asOf ? <RelyablePastPanel asOf={asOf} /> : <RelyableLivePanel />;
}

function RelyableLivePanel() {
  const query = useRelyableDashboardQuery();
  const sync = useSyncRelyableMutation();

  const onSync = async () => {
    try {
      const result = await sync.mutateAsync();
      toast.success(
        `Synced — rating ${result.dashboard.rating} (${result.emitted} new)`
      );
    } catch (error) {
      toast.error(
        isApiClientError(error)
          ? error.message
          : "Unable to sync Relyable rating"
      );
    }
  };

  const syncButton = (
    <Button
      type="button"
      size="sm"
      className="rounded-full px-4"
      disabled={sync.isPending}
      onClick={() => {
        void onSync();
      }}
      title="Push module evidence and recompute the Relyable score"
    >
      <RefreshCw
        className={sync.isPending ? "animate-spin" : undefined}
        aria-hidden
      />
      Sync
    </Button>
  );

  if (query.isLoading) {
    return (
      <section
        className="col-span-12 h-64 animate-pulse rounded-xl border border-border bg-surface-muted"
        aria-busy="true"
        aria-label="Loading Relyable rating"
      />
    );
  }

  if (query.isError) {
    return (
      <PanelChrome actions={syncButton}>
        <div className="flex items-start gap-3 px-5 py-8 sm:px-6" role="alert">
          <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl border border-border bg-surface text-muted-foreground shadow-[var(--shadow-xs)]">
            <ShieldCheck className="size-5" aria-hidden />
          </span>
          <div>
            <p className="text-sm font-medium text-foreground">
              Rating unavailable
            </p>
            <p className="mt-1 max-w-lg text-[0.8125rem] leading-relaxed text-muted-foreground">
              {isApiClientError(query.error)
                ? query.error.message
                : "Unable to load Relyable rating. Sync to initialise."}
            </p>
          </div>
        </div>
      </PanelChrome>
    );
  }

  const data = query.data!;
  const limits = data.caps
    .filter((c) => c.limit != null)
    .sort((a, b) => (a.limit as number) - (b.limit as number));
  const nextExpiry = data.nextRisks.find((r) => r.what === "expires");
  const weekUp = (data.weekDelta ?? 0) > 0;

  return (
    <PanelChrome
      subtitle={`Standard v${data.modelVersion}`}
      actions={syncButton}
    >
      <div className="grid gap-0 lg:grid-cols-[16.5rem_minmax(0,1.15fr)_minmax(0,1fr)]">
        {/* Score */}
        <div className="flex flex-col items-center px-5 py-6 text-center sm:px-6">
          <Gauge rating={data.rating} band={data.band} />

          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            <RelyableBandBadge band={data.band} name={data.bandName} />
            <StatusBadge tone="neutral">Tier {data.tier}</StatusBadge>
          </div>

          <div className="mt-5 w-full space-y-2 rounded-xl border border-border bg-surface/90 p-3.5 text-left shadow-[var(--shadow-xs)]">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-[0.75rem] text-muted-foreground">
                Verified
              </span>
              <span className="text-[0.8125rem] font-semibold tabular-nums text-foreground">
                {data.verifiedRatio}%
              </span>
            </div>
            <div className="flex items-baseline justify-between gap-2 border-t border-border-subtle pt-2">
              <span className="text-[0.75rem] text-muted-foreground">
                Scope
              </span>
              <span className="min-w-0 text-right text-[0.8125rem] text-foreground">
                <span className="block truncate">
                  {familyLabel(data.scope.family)} ·{" "}
                  {sizeBandLabel(data.scope.sizeBand)}
                </span>
                {data.scope.confirmed ? null : (
                  <Link
                    to="/organisation#rating-scope"
                    className="text-[0.75rem] font-medium text-warning underline-offset-2 hover:underline"
                  >
                    Not confirmed · Confirm
                  </Link>
                )}
              </span>
            </div>
            <div className="flex items-baseline justify-between gap-2 border-t border-border-subtle pt-2">
              <span className="text-[0.75rem] text-muted-foreground">
                Computed
              </span>
              <span className="text-[0.8125rem] text-foreground">
                {formatComputed(data.computedAt)}
              </span>
            </div>
          </div>

          <RelyableSparkline />

          {data.weekDelta != null && data.weekDelta !== 0 ? (
            <p
              className={cn(
                "mt-3 inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[0.75rem] font-semibold",
                weekUp
                  ? "border-success/20 bg-success/10 text-success"
                  : "border-destructive/20 bg-destructive/10 text-destructive"
              )}
            >
              {weekUp ? (
                <TrendingUp className="size-3.5" aria-hidden />
              ) : (
                <TrendingDown className="size-3.5" aria-hidden />
              )}
              {weekUp ? "+" : ""}
              {data.weekDelta} this week
            </p>
          ) : null}

          {limits.length ? (
            <ul className="mt-3 w-full space-y-1.5 rounded-lg border border-destructive/20 bg-destructive/8 px-3 py-2 text-left text-[0.75rem] leading-snug text-destructive">
              {limits.map((cap) => (
                <li key={`${cap.limit}-${cap.reason}`}>
                  Capped at {cap.limit}: {cap.reason}
                  {cap.items?.length ? (
                    <ul className="mt-1 list-disc space-y-0.5 pl-4">
                      {cap.items.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
        </div>

        {/* Modules */}
        <div className="px-5 py-6 sm:px-6">
          <h3 className="text-[0.75rem] font-semibold text-muted-foreground">
            What each module contributes
          </h3>
          <div className="mt-5">
            <ModuleRows modules={data.modules} />
          </div>
          <div className="mt-6 space-y-3 border-t border-border-subtle pt-4">
            <p className="text-[0.75rem] text-muted-foreground">
              Risk indicators:{" "}
              <span className="font-semibold text-foreground">
                {data.riskIndicators.clear} of {data.riskIndicators.total} clear
              </span>
            </p>
            {data.listedCertifications.length ? (
              <div className="flex flex-wrap gap-1.5">
                {data.listedCertifications.map((cert) => (
                  <span
                    key={cert}
                    className="rounded-md border border-border bg-surface px-2 py-0.5 text-[0.6875rem] font-medium text-foreground shadow-[var(--shadow-xs)]"
                  >
                    {cert}
                  </span>
                ))}
              </div>
            ) : null}
            <p className="text-[0.75rem] text-muted-foreground">
              Last updated{" "}
              {formatComputed(data.lastSyncedAt ?? data.computedAt)} · updates
              automatically
            </p>
          </div>
        </div>

        {/* Raise */}
        <div className="px-5 py-6 sm:px-6">
          <RelyableRaisePlan data={data} />
          {nextExpiry ? (
            <p className="mt-4 rounded-lg border border-warning/25 bg-warning/10 px-3 py-2.5 text-[0.75rem] text-warning-foreground">
              Next expiry:{" "}
              <span className="font-semibold">{nextExpiry.label}</span>
              <span className="text-muted-foreground">
                {" "}
                · {Math.max(0, nextExpiry.in)} days
              </span>
            </p>
          ) : null}
        </div>
      </div>
    </PanelChrome>
  );
}
