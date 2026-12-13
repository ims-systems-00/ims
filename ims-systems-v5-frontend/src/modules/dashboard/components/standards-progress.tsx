import { useState } from "react";
import { Link } from "react-router-dom";
import { Button } from "@/shared/components/ui/button";
import {
  toolkitDisplayLabel,
  toolkitPath,
  useComplianceToolkitsQuery,
  type ComplianceToolkitSummary,
} from "@/modules/compliance";
import { useLiveHealthQuery } from "@/modules/live-compliance/hooks/use-live-compliance";
import { LIVE_STANDARDS } from "@/modules/live-compliance/types";
import { ScoreRing, SegmentBar } from "./living-visuals";
import { MeasureLabel } from "@/shared/components/measure-label";
import { COMPLIANCE_MEASURES } from "@/shared/lib/compliance-measures";

const VISIBLE_LIMIT = 6;

const isLiveStandard = (name: string) =>
  (LIVE_STANDARDS as readonly string[]).includes(name);

type LiveHealth = ReturnType<typeof useLiveHealthQuery>;

/** Evidence-checked figures: readiness ring plus the clause mix behind it. */
function LiveCard({
  row,
}: {
  row: NonNullable<LiveHealth["data"]>["standards"][number];
}) {
  return (
    <Link to="/compliance/live" className="ld-card block p-5">
      <div className="flex items-center gap-4">
        <ScoreRing
          value={row.percentage}
          label={`${row.standard}: ${Math.round(row.percentage)}% ${COMPLIANCE_MEASURES.auditReady.label.toLowerCase()}`}
        >
          <span className="text-xl">{Math.round(row.percentage)}%</span>
        </ScoreRing>
        <div className="min-w-0">
          <p className="ld-eyebrow">
            <MeasureLabel measure="auditReady" />
          </p>
          <h3 className="mt-0.5 text-[1.0625rem]">{row.standard}</h3>
          <p className="text-[0.8125rem] text-muted-foreground">
            {row.sustained + row.implemented} of {row.total} clauses in place
          </p>
        </div>
      </div>
      <div className="mt-4 border-t border-border-subtle pt-4">
        <SegmentBar
          ariaLabel={`${row.standard} clauses by status`}
          segments={[
            { label: "In place", value: row.sustained + row.implemented, color: "var(--ld-good)" },
            { label: "In progress", value: row.inProgress, color: "var(--ld-c1)" },
            { label: "At risk", value: row.atRisk, color: "var(--ld-warn)" },
            { label: "Lapsed", value: row.lapsed, color: "var(--ld-bad)" },
            { label: "Not started", value: row.notStarted, color: "var(--ld-c7)" },
          ]}
        />
      </div>
    </Link>
  );
}

/** Figures users recorded themselves; no ring, so it never reads as live. */
function ToolkitCard({
  toolkit,
  note,
}: {
  toolkit: ComplianceToolkitSummary;
  note?: string;
}) {
  const percentage = Math.round(toolkit.totalPercentage ?? 0);
  return (
    <Link to={toolkitPath(toolkit.name)} className="ld-card block p-5">
      <p className="ld-mini">
        {toolkit.provisioned ? <MeasureLabel measure="selfAssessed" /> : "Not started"}
      </p>
      <div className="mt-0.5 flex items-baseline justify-between gap-3">
        <h3 className="min-w-0 text-[1.0625rem]">{toolkitDisplayLabel(toolkit.name)}</h3>
        {toolkit.provisioned ? <span className="ld-value !text-2xl">{percentage}%</span> : null}
      </div>
      {toolkit.provisioned ? (
        <>
          <div className="ld-track my-3" aria-hidden>
            <span style={{ width: `${Math.min(100, percentage)}%`, background: "var(--ld-accent)" }} />
          </div>
          <p className="text-[0.8125rem] text-muted-foreground">
            {toolkit.controlsImplemented ?? 0} of {toolkit.controlsSelected ?? 0} selected
            controls implemented
          </p>
          {note ? <p className="mt-1 text-[0.8125rem] text-muted-foreground">{note}</p> : null}
        </>
      ) : (
        <p className="mt-3 text-[0.8125rem] font-medium text-primary">Set up this standard</p>
      )}
    </Link>
  );
}

/** One card per subscribed standard, the live-checked ones first. */
export function StandardsProgress({ liveEnabled }: { liveEnabled: boolean }) {
  const toolkitsQuery = useComplianceToolkitsQuery();
  const healthQuery = useLiveHealthQuery(undefined, liveEnabled);
  const [showAll, setShowAll] = useState(false);

  if (toolkitsQuery.isPending || (liveEnabled && healthQuery.isPending)) {
    return (
      <p className="text-sm text-muted-foreground" role="status">
        Loading standards…
      </p>
    );
  }
  if (!toolkitsQuery.data) {
    return (
      <p className="ims-alert ims-alert-error" role="alert">
        Unable to load standards progress.
      </p>
    );
  }

  const licensed = toolkitsQuery.data.filter((row) => row.licensed);
  const toolkits = [
    ...licensed.filter((row) => isLiveStandard(row.name)),
    ...licensed.filter((row) => !isLiveStandard(row.name)),
  ];
  if (!toolkits.length) {
    return (
      <p className="text-sm text-muted-foreground">
        No compliance standards on this subscription.
      </p>
    );
  }

  return (
    <section aria-label="Standards progress">
      <div className="grid items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
        {(showAll ? toolkits : toolkits.slice(0, VISIBLE_LIMIT)).map((toolkit) => {
          const live =
            liveEnabled && toolkit.provisioned
              ? healthQuery.data?.standards.find((row) => row.standard === toolkit.name)
              : undefined;
          return live ? (
            <LiveCard key={toolkit.name} row={live} />
          ) : (
            <ToolkitCard
              key={toolkit.name}
              toolkit={toolkit}
              note={
                isLiveStandard(toolkit.name) && liveEnabled
                  ? "Live evidence checks unavailable."
                  : undefined
              }
            />
          );
        })}
      </div>
      {toolkits.length > VISIBLE_LIMIT ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="mt-4 rounded-full px-4"
          aria-expanded={showAll}
          onClick={() => setShowAll((value) => !value)}
        >
          {showAll ? "Show fewer" : `View all ${toolkits.length} standards`}
        </Button>
      ) : null}
    </section>
  );
}
