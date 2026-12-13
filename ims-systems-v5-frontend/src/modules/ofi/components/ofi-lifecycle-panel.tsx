import { UserLabel } from "@/modules/users";
import { OfiStatusBadge } from "./ofi-badges";
import type { Ofi } from "../types";
import { formatDateTime } from "@/shared/lib/format-date";
import { LifecycleStepDot } from "@/shared/celebrate";

type OfiLifecyclePanelProps = {
  ofi: Ofi;
};

type LifecycleStep = {
  id: string;
  label: string;
  done: boolean;
  on: string | null;
  by: string | null;
};

function buildSteps(ofi: Ofi): LifecycleStep[] {
  const status = ofi.implemented.status;
  const inProgress = status === "In Progress" || status === "Implemented";
  const implemented = status === "Implemented";

  return [
    {
      id: "raised",
      label: "Raised",
      done: true,
      on: ofi.createdOn,
      by: ofi.createdBy,
    },
    {
      id: "in_progress",
      label: "In Progress",
      done: inProgress,
      on: inProgress ? (ofi.updatedOn ?? ofi.implemented.on) : null,
      by: null,
    },
    {
      id: "implemented",
      label: "Implemented",
      done: implemented,
      on: ofi.implemented.on,
      by: ofi.implemented.by,
    },
  ];
}

/**
 * OFI lifecycle tab — raised / in progress / implemented timeline.
 */
export function OfiLifecyclePanel({ ofi }: OfiLifecyclePanelProps) {
  const steps = buildSteps(ofi);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="ims-text-meta">Current status</span>
        <OfiStatusBadge status={ofi.displayStatus} />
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
                  {step.done
                    ? step.on
                      ? formatDateTime(step.on)
                      : "—"
                    : "Not yet"}
                </p>
              </div>
              {step.done && step.by ? (
                <p className="text-sm text-muted-foreground">
                  By <UserLabel userId={step.by} emptyLabel="—" />
                </p>
              ) : null}
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}
