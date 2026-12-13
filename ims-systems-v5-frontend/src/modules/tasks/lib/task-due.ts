import type { TaskStatus } from "../types";

export type TaskDueState = "done" | "overdue" | "due-this-week" | "open";

/** Where a task stands against its due date (L25; kit `taskState`). */
export function taskDueState(
  task: { status: TaskStatus; dueDate?: string | Date | null },
  today: Date = new Date()
): TaskDueState {
  if (task.status === "Complete") return "done";
  if (!task.dueDate) return "open";
  const due = new Date(task.dueDate);
  if (Number.isNaN(due.getTime())) return "open";
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const dueDay = new Date(due.getFullYear(), due.getMonth(), due.getDate());
  const days = Math.round((dueDay.getTime() - start.getTime()) / 86_400_000);
  if (days < 0) return "overdue";
  return days <= 7 ? "due-this-week" : "open";
}
