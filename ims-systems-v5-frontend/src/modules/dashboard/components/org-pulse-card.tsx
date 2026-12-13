import { isOrganisationalCriticalArea, organisationalStateTone, formatInteger } from "../lib/format";
import type { LiveDashboard, OrganisationalState } from "../types";
import { EcgLine } from "./living-visuals";

/** Plain-language drivers, worst first, from the live module counts. */
function pulseDrivers(dashboard: LiveDashboard): string[] {
  const { risks, incidents, suppliers } = dashboard.modules;
  const drivers: string[] = [];
  const add = (count: number | undefined, one: string, many: string) => {
    if (count) drivers.push(`${formatInteger(count)} ${count === 1 ? one : many}`);
  };
  add(risks?.byScoreBand.high, "high-scoring risk", "high-scoring risks");
  add(risks?.escalated, "escalated risk", "escalated risks");
  // Every incident still to close, escalated included (L12).
  add(
    incidents ? (incidents.unresolved ?? incidents.open + incidents.escalated) : undefined,
    "open incident",
    "open incidents"
  );
  add(
    suppliers?.supplierCompliance.inCompliant,
    "non-compliant supplier",
    "non-compliant suppliers"
  );
  return drivers.slice(0, 3);
}

export function OrgPulseCard({
  state,
  confidence,
  criticalArea,
  isCriticalLoading,
  dashboard,
}: {
  state?: OrganisationalState;
  confidence?: number;
  criticalArea?: string | null;
  isCriticalLoading: boolean;
  dashboard: LiveDashboard;
}) {
  const tone = state ? organisationalStateTone(state) : "neutral";
  const drivers = pulseDrivers(dashboard);
  const { risks, incidents, suppliers } = dashboard.modules;
  const moduleDataMissing = !risks || !incidents || !suppliers;

  return (
    <section
      className="ld-card ld-pulse col-span-12 flex flex-col justify-between gap-5 p-5 sm:p-6 xl:col-span-6"
      data-tone={tone}
      aria-label="Organisational pulse"
    >
      <div>
        <p className="ld-eyebrow">Organisational pulse</p>
        <div className="mt-2 grid items-center gap-x-5 gap-y-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div>
            <h2 className="flex items-center gap-3 text-[2.35rem] font-bold leading-tight tracking-tight text-foreground">
              <span
                className="size-3 shrink-0 rounded-full bg-[var(--tone)]"
                aria-hidden
              />
              {state ?? "—"}
            </h2>
            <p className="mt-1 text-[0.8125rem] leading-relaxed text-muted-foreground">
              Live posture from every module. Treat it as the first signal
              before drilling in.
            </p>
          </div>
          <EcgLine />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-x-7 gap-y-4 sm:grid-cols-[auto_auto_minmax(0,1fr)]">
        <div>
          <p className="ld-mini">Confidence</p>
          <p className="mt-1 text-3xl font-bold tracking-tight text-foreground">
            {confidence != null ? `${formatInteger(confidence)}%` : "—"}
          </p>
        </div>
        <div className="min-w-0">
          <p className="ld-mini">Critical area</p>
          <p className="mt-2 text-lg font-bold leading-tight text-foreground">
            {isCriticalLoading && criticalArea == null
              ? "Loading…"
              : isOrganisationalCriticalArea(criticalArea)
                ? criticalArea
                : "None flagged"}
          </p>
        </div>
        <div className="col-span-2 min-w-0 sm:col-span-1">
          <p className="ld-mini">Needs attention</p>
          <p className="mt-1.5 text-[0.8125rem] leading-relaxed text-muted-foreground">
            {drivers.length
              ? `${drivers.join(", ")}.`
              : moduleDataMissing
                ? "Some module data is unavailable."
                : "No high-scoring risks, open incidents or non-compliant suppliers."}
          </p>
        </div>
      </div>
    </section>
  );
}
