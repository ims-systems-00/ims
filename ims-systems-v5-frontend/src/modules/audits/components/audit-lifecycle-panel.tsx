import { UserLabel } from "@/modules/users";
import { AuditStatusBadge } from "./audit-badges";
import type { Audit, LifecycleFlag } from "../types";
import { formatDateTime } from "@/shared/lib/format-date";
import { LifecycleStepDot } from "@/shared/celebrate";

type AuditLifecyclePanelProps = {
  audit: Audit;
};

type LifecycleStep = {
  id: string;
  label: string;
  done: boolean;
  on: string | null;
  by: string | null;
  detail?: string | null;
};

function buildSteps(audit: Audit): LifecycleStep[] {
  const flag = (value: LifecycleFlag) => ({
    done: value.status,
    on: value.on,
    by: value.by,
  });

  return [
    {
      id: "scheduled",
      label: "Scheduled",
      done: true,
      on: audit.createdOn,
      by: audit.createdBy,
    },
    {
      id: "completed",
      label: "Completed",
      ...flag(audit.completed),
      detail: audit.completed.status
        ? "Findings are promoted to Incidents, Risks, and OFI with a source link to this audit."
        : null,
    },
  ];
}

/**
 * Audit lifecycle tab — scheduled / completed timeline.
 */
export function AuditLifecyclePanel({ audit }: AuditLifecyclePanelProps) {
  const steps = buildSteps(audit);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="ims-text-meta">Current status</span>
        <AuditStatusBadge status={audit.displayStatus} />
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
