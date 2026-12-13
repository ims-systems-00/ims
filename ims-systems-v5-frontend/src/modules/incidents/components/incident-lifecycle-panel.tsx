import { UserLabel } from "@/modules/users";
import { IncidentStatusBadge } from "./incident-badges";
import type { Incident, LifecycleFlag } from "../types";
import { formatDateTime } from "@/shared/lib/format-date";
import { LifecycleStepDot } from "@/shared/celebrate";

type IncidentLifecyclePanelProps = {
  incident: Incident;
};

type LifecycleStep = {
  id: string;
  label: string;
  done: boolean;
  on: string | null;
  by: string | null;
  detail?: string | null;
};

function buildSteps(incident: Incident): LifecycleStep[] {
  const flag = (value: LifecycleFlag) => ({
    done: value.status,
    on: value.on,
    by: value.by,
  });

  return [
    {
      id: "raised",
      label: "Raised",
      done: true,
      on: incident.raisedOn,
      by: incident.raisedBy,
    },
    {
      id: "escalated",
      label: "Escalated",
      ...flag(incident.escalated),
    },
    {
      id: "resolved",
      label: "Resolved",
      ...flag(incident.resolved),
      detail: incident.resolution?.trim() || null,
    },
  ];
}

/**
 * Incident lifecycle tab — raised / escalated / resolved timeline.
 */
export function IncidentLifecyclePanel({
  incident,
}: IncidentLifecyclePanelProps) {
  const steps = buildSteps(incident);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="ims-text-meta">Current status</span>
        <IncidentStatusBadge status={incident.displayStatus} />
      </div>

      <ol className="relative space-y-0 border-l border-border-subtle pl-4">
        {steps.map((step) => (
          <li key={step.id} className="relative pb-5 last:pb-0">
            <LifecycleStepDot done={step.done} />
            <div className="space-y-1">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <p
                  className={
                    step.done
                      ? "text-sm font-medium text-foreground"
                      : "text-sm font-medium text-muted-foreground"
                  }
                >
                  {step.label}
                </p>
                <p className="ims-text-meta">
                  {step.done ? formatDateTime(step.on) : "Not yet"}
                </p>
              </div>
              {step.done ? (
                <p className="text-sm text-muted-foreground">
                  By <UserLabel userId={step.by} emptyLabel="—" />
                </p>
              ) : null}
              {step.done && step.detail ? (
                <p className="text-sm leading-relaxed text-muted-foreground whitespace-pre-wrap">
                  {step.detail}
                </p>
              ) : null}
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}
