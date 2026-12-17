import { useMemo, useState } from "react";
import { Loader2, Plus, Wand2 } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { EmptyState } from "@/shared/components/empty-state";
import { EntityTableRow } from "@/shared/components/entity-table-row";
import { FormField } from "@/shared/components/form-field";
import { RowActionsMenu, type RowActionItem } from "@/shared/components/row-actions-menu";
import { Button } from "@/shared/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/components/ui/dialog";
import { PageLoader } from "@/shared/components/ims-loader";
import { useSheetAction } from "@/shared/hooks/use-sheet-action";
import { cn } from "@/shared/lib/utils";
import {
  useAssignmentsQuery,
  useCompetenciesQuery,
  usePeopleQuery,
  useRunAutoAssignMutation,
  useTrainingSettingsQuery,
  useUpdateAssignmentMutation,
} from "../hooks/use-training";
import { plural } from "../lib/course-editor";
import {
  ASSIGNMENT_REASON_LABELS,
  formatDate,
  todayIso,
} from "../lib/training-display";
import {
  TRAINING_OPEN_ASSIGNMENT_STATUSES,
  type TrainingAssignment,
  type TrainingAssignmentStatus,
} from "../types";
import { TrainingAssignCourseSheet } from "./training-assign-course-sheet";
import { TrainingAssignmentStatusBadge } from "./training-badges";

type Filter = "open" | "needs-support" | "passed" | "cancelled" | "all";

const FILTERS: Array<{ id: Filter; label: string }> = [
  { id: "open", label: "To do" },
  { id: "needs-support", label: "Needs support" },
  { id: "passed", label: "Passed" },
  { id: "cancelled", label: "Cancelled" },
  { id: "all", label: "All" },
];

function parseFilter(value: string | null): Filter {
  return FILTERS.some((f) => f.id === value) ? (value as Filter) : "open";
}

function isOpen(status: TrainingAssignmentStatus): boolean {
  return TRAINING_OPEN_ASSIGNMENT_STATUSES.includes(status);
}

type TrainingAssignmentsPanelProps = {
  canEdit?: boolean;
  onOpenPerson: (id: string) => void;
};

/**
 * Training Courses: who has which course to do, by when, and how it went.
 * Assign by hand, run auto-assign from the matrix, and support people who
 * used all their attempts.
 */
export function TrainingAssignmentsPanel({
  canEdit = true,
  onOpenPerson,
}: TrainingAssignmentsPanelProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const filter = parseFilter(searchParams.get("status"));

  const assignmentsQuery = useAssignmentsQuery();
  const peopleQuery = usePeopleQuery();
  const compsQuery = useCompetenciesQuery();
  const settingsQuery = useTrainingSettingsQuery();
  const autoMutation = useRunAutoAssignMutation();
  const updateMutation = useUpdateAssignmentMutation();
  const action = useSheetAction();

  const [assignOpen, setAssignOpen] = useState(false);
  const [dueFor, setDueFor] = useState<TrainingAssignment | null>(null);
  const [dueValue, setDueValue] = useState("");
  const [attemptFor, setAttemptFor] = useState<TrainingAssignment | null>(null);
  const [attemptNote, setAttemptNote] = useState("");

  const all = useMemo(() => assignmentsQuery.data?.items ?? [], [assignmentsQuery.data]);
  const counts = assignmentsQuery.data?.counts ?? {};
  const people = useMemo(() => peopleQuery.data ?? [], [peopleQuery.data]);
  const comps = useMemo(() => compsQuery.data ?? [], [compsQuery.data]);
  const personName = (id: string) => people.find((p) => p.id === id)?.name ?? "Unknown person";
  const courseName = (cid: string) => comps.find((c) => c.id === cid)?.name ?? "Course";

  const filterCount = (f: Filter): number => {
    if (f === "open") return (counts.assigned ?? 0) + (counts["in-progress"] ?? 0) + (counts.failed ?? 0);
    if (f === "all") return all.length;
    return counts[f] ?? 0;
  };

  const rows = useMemo(() => {
    const shown = all.filter((a) =>
      filter === "all" ? true : filter === "open" ? isOpen(a.status) : a.status === filter
    );
    // Soonest due first while there is something to do; latest change first otherwise.
    return [...shown].sort((a, b) =>
      filter === "open" || filter === "needs-support"
        ? a.due.localeCompare(b.due)
        : b.updatedAt.localeCompare(a.updatedAt)
    );
  }, [all, filter]);

  function setFilter(next: Filter) {
    const params = new URLSearchParams(searchParams);
    if (next === "open") params.delete("status");
    else params.set("status", next);
    setSearchParams(params, { replace: true });
  }

  async function handleAuto() {
    await action.run("training.assign.auto", {
      save: () => autoMutation.mutateAsync(),
      fromSaved: (r) => {
        const by = r.byReason ?? {};
        const count = (n: number | undefined, what: string) => (n ? plural(n, what) : undefined);
        return {
          created: r.created ? plural(r.created, "course") : "No courses",
          made: r.created ? plural(r.created, "course") : undefined,
          role: count(by.role, "course"),
          renewal: count(by.renewal, "course"),
          newStarter: count(by["new-starter"], "course"),
          none: r.created === 0,
        };
      },
      stay: true,
      errorMessage: "Unable to run auto-assign",
    });
  }

  async function handleCancel(a: TrainingAssignment) {
    await action.run("training.assign.cancel", {
      save: () => updateMutation.mutateAsync({ id: a.id, body: { cancel: true } }),
      record: { name: courseName(a.cid), person: personName(a.personId) },
      stay: true,
      errorMessage: "Unable to cancel the assignment",
    });
  }

  async function handleDue() {
    if (!dueFor || !dueValue) return;
    const target = dueFor;
    await action.run("training.assign.due", {
      save: () => updateMutation.mutateAsync({ id: target.id, body: { due: dueValue } }),
      record: { due: formatDate(dueValue) },
      close: () => setDueFor(null),
      stay: true,
      errorMessage: "Unable to change the due date",
    });
  }

  async function handleAttempt() {
    const note = attemptNote.trim();
    if (!attemptFor || !note) return;
    const target = attemptFor;
    await action.run("training.assign.attempt", {
      save: () =>
        updateMutation.mutateAsync({ id: target.id, body: { grantAttempt: true, note } }),
      record: { name: courseName(target.cid), person: personName(target.personId) },
      subtitle: courseName(target.cid),
      close: () => setAttemptFor(null),
      stay: true,
      errorMessage: "Unable to give another attempt",
    });
  }

  function rowActions(a: TrainingAssignment): RowActionItem[] {
    if (!canEdit) return [];
    const items: RowActionItem[] = [];
    if (a.status === "needs-support") {
      items.push({
        id: "attempt",
        label: "Give another attempt…",
        onSelect: () => {
          setAttemptNote("");
          setAttemptFor(a);
        },
      });
    }
    if (isOpen(a.status)) {
      items.push({
        id: "due",
        label: "Change due date…",
        onSelect: () => {
          setDueValue(a.due);
          setDueFor(a);
        },
      });
    }
    if (isOpen(a.status) || a.status === "needs-support") {
      items.push({
        id: "cancel",
        label: "Cancel assignment",
        variant: "destructive",
        onSelect: () => void handleCancel(a),
      });
    }
    return items;
  }

  if (assignmentsQuery.isLoading) {
    return <PageLoader label="Loading assignments…" />;
  }

  const today = todayIso();
  const autoOn = settingsQuery.data?.autoAssign ?? false;

  return (
    <div className="space-y-4">
      <div className="ims-toolbar flex-wrap">
        <div className="flex-1">
          <h2 className="text-lg font-semibold tracking-tight">Assignments</h2>
          <p className="text-sm text-muted-foreground">
            Courses people have to complete, by when, and how they did.
            {autoOn ? " Auto-assign runs each night." : ""}
          </p>
        </div>
        {canEdit ? (
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={autoMutation.isPending || action.pending}
              onClick={() => void handleAuto()}
            >
              {autoMutation.isPending ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Wand2 className="size-3.5" />
              )}
              Run auto-assign
            </Button>
            <Button type="button" size="sm" onClick={() => setAssignOpen(true)}>
              <Plus className="size-3.5" /> Assign course
            </Button>
          </div>
        ) : null}
      </div>

      <div
        className="inline-flex flex-wrap rounded-lg border border-border-subtle bg-card p-0.5"
        role="group"
        aria-label="Filter assignments"
      >
        {FILTERS.map((f) => {
          const selected = filter === f.id;
          const n = filterCount(f.id);
          return (
            <button
              key={f.id}
              type="button"
              aria-pressed={selected}
              onClick={() => setFilter(f.id)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-sm transition-colors",
                selected
                  ? "bg-muted font-medium text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              {f.label}
              <span
                className={cn(
                  "tabular-nums text-xs",
                  f.id === "needs-support" && n > 0 ? "text-destructive" : "text-muted-foreground"
                )}
              >
                {n}
              </span>
            </button>
          );
        })}
      </div>

      {rows.length === 0 ? (
        <EmptyState
          title={
            all.length === 0
              ? "No courses assigned yet"
              : filter === "needs-support"
                ? "Nobody needs support"
                : "Nothing here"
          }
          description={
            all.length === 0
              ? canEdit
                ? "Assign a course to people, or run auto-assign to cover the gaps in your training matrix."
                : "Courses assigned to people will show here."
              : "No assignments match this filter."
          }
        />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border-subtle">
          <table className="ims-table w-full">
            <thead>
              <tr>
                <th>Person</th>
                <th>Course</th>
                <th>Due</th>
                <th>Status</th>
                <th>Result</th>
                {canEdit ? <th className="w-10" aria-label="Actions" /> : null}
              </tr>
            </thead>
            <tbody>
              {rows.map((a) => {
                const overdue = isOpen(a.status) && a.due < today;
                const actions = rowActions(a);
                return (
                  <EntityTableRow key={a.id} onOpen={() => onOpenPerson(a.personId)}>
                    <td>
                      <div className="font-medium">{personName(a.personId)}</div>
                      <div className="ims-text-meta">{ASSIGNMENT_REASON_LABELS[a.reason]}</div>
                    </td>
                    <td>
                      <div>{courseName(a.cid)}</div>
                      <div className="ims-text-meta">
                        {a.kind === "course" ? "Online course" : "Certificate or session"}
                      </div>
                    </td>
                    <td className={cn("whitespace-nowrap", overdue && "text-destructive")}>
                      {isOpen(a.status) || a.status === "needs-support" ? formatDate(a.due) : "—"}
                      {overdue ? <div className="text-xs">Overdue</div> : null}
                    </td>
                    <td>
                      <TrainingAssignmentStatusBadge status={a.status} />
                      {a.supportNote ? (
                        <div className="ims-text-meta mt-1 max-w-[16rem] truncate" title={a.supportNote}>
                          Support: {a.supportNote}
                        </div>
                      ) : null}
                    </td>
                    <td className="text-sm">
                      {a.attemptsUsed > 0 ? (
                        <>
                          <span className="tabular-nums">
                            {a.status === "passed" ? a.lastScore : a.bestScore}%
                          </span>
                          <span className="ims-text-meta">
                            {" "}
                            · {plural(a.attemptsUsed, "attempt")}
                          </span>
                        </>
                      ) : a.status === "passed" ? (
                        <span className="ims-text-meta">
                          {a.completedAt ? formatDate(a.completedAt) : "Done"}
                        </span>
                      ) : (
                        <span className="ims-text-meta">—</span>
                      )}
                    </td>
                    {canEdit ? (
                      <td className="text-right">
                        <RowActionsMenu actions={actions} />
                      </td>
                    ) : null}
                  </EntityTableRow>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {canEdit ? (
        <TrainingAssignCourseSheet
          open={assignOpen}
          onOpenChange={setAssignOpen}
          people={people}
          competencies={comps}
          assignments={all}
          missingDueDays={settingsQuery.data?.missingDueDays ?? 30}
        />
      ) : null}

      <Dialog open={Boolean(dueFor)} onOpenChange={(next) => !next && setDueFor(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Change due date</DialogTitle>
            <DialogDescription>
              {dueFor ? `${courseName(dueFor.cid)} for ${personName(dueFor.personId)}` : null}
            </DialogDescription>
          </DialogHeader>
          <FormField label="Due date" htmlFor="assignment-due">
            <input
              id="assignment-due"
              type="date"
              className="ims-field"
              min={today}
              value={dueValue}
              onChange={(e) => setDueValue(e.target.value)}
            />
          </FormField>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDueFor(null)}>
              Cancel
            </Button>
            <Button
              type="button"
              disabled={!dueValue || dueValue < today || action.pending}
              onClick={() => void handleDue()}
            >
              Save due date
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(attemptFor)} onOpenChange={(next) => !next && setAttemptFor(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Give another attempt</DialogTitle>
            <DialogDescription>
              {attemptFor
                ? `${personName(attemptFor.personId)} used every attempt at ${courseName(attemptFor.cid)}${
                    attemptFor.bestScore != null ? ` (best ${attemptFor.bestScore}%)` : ""
                  }. Note the support you gave before they try again.`
                : null}
            </DialogDescription>
          </DialogHeader>
          <FormField
            label="Support given"
            htmlFor="assignment-support"
            required
            description="Kept with the assignment and sent to them with the new attempt."
          >
            <textarea
              id="assignment-support"
              className="ims-field min-h-[90px]"
              maxLength={1000}
              value={attemptNote}
              onChange={(e) => setAttemptNote(e.target.value)}
            />
          </FormField>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setAttemptFor(null)}>
              Cancel
            </Button>
            <Button
              type="button"
              disabled={!attemptNote.trim() || action.pending}
              onClick={() => void handleAttempt()}
            >
              Give 1 more attempt
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
