import { StatusBadge } from "@/shared/components/status-badge";
import type {
  AssigneeAcceptance,
  TaskPriority,
  TaskStatus,
} from "../types";
import { taskDueState } from "../lib/task-due";

const statusTone: Record<
  TaskStatus,
  "neutral" | "success" | "warning" | "destructive" | "info"
> = {
  Pending: "warning",
  "In progress": "info",
  Complete: "success",
};

export function TaskStatusBadge({ status }: { status: TaskStatus }) {
  return <StatusBadge tone={statusTone[status]}>{status}</StatusBadge>;
}

const priorityTone: Record<
  TaskPriority,
  "neutral" | "success" | "warning" | "destructive" | "info"
> = {
  High: "destructive",
  Medium: "warning",
  Low: "neutral",
};

export function TaskPriorityBadge({ priority }: { priority: TaskPriority }) {
  return <StatusBadge tone={priorityTone[priority]}>{priority}</StatusBadge>;
}

const acceptanceTone: Record<
  AssigneeAcceptance,
  "neutral" | "success" | "warning" | "destructive" | "info"
> = {
  Pending: "warning",
  Accepted: "success",
  Declined: "destructive",
};

export function AssigneeAcceptanceBadge({
  acceptance,
}: {
  acceptance: AssigneeAcceptance;
}) {
  return (
    <StatusBadge tone={acceptanceTone[acceptance]}>{acceptance}</StatusBadge>
  );
}

export function TaskDueBadge({
  task,
}: {
  task: { status: TaskStatus; dueDate?: string | Date | null };
}) {
  const state = taskDueState(task);
  if (state === "overdue") return <StatusBadge tone="destructive">Overdue</StatusBadge>;
  if (state === "due-this-week") return <StatusBadge tone="warning">Due this week</StatusBadge>;
  return null;
}
