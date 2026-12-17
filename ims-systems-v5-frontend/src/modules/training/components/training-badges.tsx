import { StatusBadge } from "@/shared/components/status-badge";
import { ASSIGNMENT_STATUS_LABELS, cellLabel } from "../lib/training-display";
import type {
  TrainingAssignmentStatus,
  TrainingCellState,
  TrainingPersonStatus,
  TrainingRequirementLevel,
  TrainingSessionStatus,
} from "../types";

export function TrainingCellBadge({
  state,
}: {
  state: TrainingCellState | undefined;
}) {
  const tone =
    state === "over" || state === "none"
      ? "destructive"
      : state === "soon" || state === "grace"
        ? "warning"
        : state === "ok"
          ? "success"
          : "neutral";
  return <StatusBadge tone={tone}>{cellLabel(state)}</StatusBadge>;
}

export function TrainingPersonStatusBadge({
  status,
}: {
  status: TrainingPersonStatus | string;
}) {
  const tone =
    status === "Active"
      ? "success"
      : status === "Pre-start"
        ? "warning"
        : "neutral";
  return <StatusBadge tone={tone}>{status}</StatusBadge>;
}

export function TrainingSessionStatusBadge({
  status,
}: {
  status: TrainingSessionStatus | string;
}) {
  const tone =
    status === "Completed"
      ? "success"
      : status === "Planned"
        ? "warning"
        : "neutral";
  return <StatusBadge tone={tone}>{status}</StatusBadge>;
}

export function TrainingLevelBadge({
  level,
}: {
  level: TrainingRequirementLevel | string;
}) {
  const tone =
    level === "mandatory"
      ? "destructive"
      : level === "desirable"
        ? "warning"
        : "neutral";
  return (
    <StatusBadge tone={tone}>
      {level === "mandatory"
        ? "Mandatory"
        : level === "desirable"
          ? "Desirable"
          : "Exempt"}
    </StatusBadge>
  );
}

export function TrainingAssignmentStatusBadge({
  status,
}: {
  status: TrainingAssignmentStatus;
}) {
  const tone =
    status === "passed"
      ? "success"
      : status === "needs-support"
        ? "destructive"
        : status === "failed" || status === "in-progress"
          ? "warning"
          : status === "assigned"
            ? "info"
            : "neutral";
  return <StatusBadge tone={tone}>{ASSIGNMENT_STATUS_LABELS[status]}</StatusBadge>;
}
