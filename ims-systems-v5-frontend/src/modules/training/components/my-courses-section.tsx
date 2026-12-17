import { ArrowRight, FileText } from "lucide-react";
import type { LearnerChannel } from "../api/training";
import { openCourseCertificate } from "../lib/certificate";
import { Button } from "@/shared/components/ui/button";
import { cn } from "@/shared/lib/utils";
import { plural } from "../lib/course-editor";
import { formatDate, todayIso } from "../lib/training-display";
import type { MyTrainingAssignment } from "../types";
import { TrainingAssignmentStatusBadge } from "./training-badges";

const OPEN = ["assigned", "in-progress", "failed"];

function actionLabel(a: MyTrainingAssignment): string {
  if (a.status === "failed") return "Try again";
  if (a.status === "in-progress") return "Continue";
  return "Start";
}

/**
 * The learner's assigned courses: what to do (soonest due first), anything
 * waiting on their manager, then what they've completed.
 */
export function MyCoursesSection({
  assignments,
  onOpen,
  evidenceHint,
  channel,
}: {
  assignments: MyTrainingAssignment[];
  onOpen: (assignment: MyTrainingAssignment) => void;
  /** What to do for a course without online content, on this page. */
  evidenceHint: string;
  /** Where certificates are fetched from; without it, none are offered. */
  channel?: LearnerChannel;
}) {
  const today = todayIso();
  const todo = assignments
    .filter((a) => OPEN.includes(a.status) || a.status === "needs-support")
    .sort((a, b) => a.due.localeCompare(b.due));
  const done = assignments
    .filter((a) => a.status === "passed")
    .sort((a, b) => (b.completedAt ?? "").localeCompare(a.completedAt ?? ""))
    .slice(0, 10);

  if (!todo.length && !done.length) {
    return (
      <p className="rounded-xl border border-dashed border-border-subtle px-4 py-6 text-center text-sm text-muted-foreground">
        No courses assigned to you right now.
      </p>
    );
  }

  return (
    <div className="space-y-5">
      {todo.length ? (
        <ul className="divide-y divide-border-subtle overflow-hidden rounded-xl border border-border-subtle bg-card">
          {todo.map((a) => {
            const overdue = a.due < today && a.status !== "needs-support";
            const playable = a.kind === "course" && a.content && OPEN.includes(a.status);
            const c = a.content;
            const minutes = c ? c.modules.reduce((s, m) => s + (m.minutes || 0), 0) : 0;
            return (
              <li key={a.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{a.course}</span>
                    <TrainingAssignmentStatusBadge status={a.status} />
                  </div>
                  <div className="ims-text-meta mt-0.5">
                    {a.status === "needs-support" ? (
                      "You've used every attempt. Your manager will be in touch to help."
                    ) : (
                      <>
                        <span className={cn(overdue && "text-destructive")}>
                          {overdue ? "Overdue: was due" : "Due"} {formatDate(a.due)}
                        </span>
                        {c
                          ? [
                              c.modules.length ? ` · ${plural(c.modules.length, "module")}` : "",
                              minutes ? ` · about ${plural(minutes, "minute")}` : "",
                              c.assessment ? ` · assessment, pass mark ${c.assessment.passMark}%` : "",
                              a.attemptsLeft != null && a.attemptsUsed > 0
                                ? ` · ${plural(a.attemptsLeft, "attempt")} left`
                                : "",
                            ].join("")
                          : ` · ${evidenceHint}`}
                      </>
                    )}
                  </div>
                </div>
                {playable ? (
                  <Button type="button" size="sm" onClick={() => onOpen(a)}>
                    {actionLabel(a)} <ArrowRight className="size-3.5" />
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">Nothing to do right now.</p>
      )}

      {done.length ? (
        <div className="space-y-2">
          <h3 className="ims-text-label">Completed</h3>
          <ul className="divide-y divide-border-subtle overflow-hidden rounded-xl border border-border-subtle bg-card">
            {done.map((a) => (
              <li key={a.id} className="flex items-center gap-4 px-4 py-2.5 text-sm">
                <span className="min-w-0 flex-1 truncate">{a.course}</span>
                {a.lastScore != null ? (
                  <span className="tabular-nums text-muted-foreground">{a.lastScore}%</span>
                ) : null}
                <span className="ims-text-meta whitespace-nowrap">
                  {a.completedAt ? formatDate(a.completedAt) : ""}
                </span>
                {channel && a.lastScore != null ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="-my-1"
                    onClick={() => void openCourseCertificate(channel, a.id)}
                  >
                    <FileText className="size-3.5" /> Certificate
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
