import { useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { AppSheet } from "@/shared/components/app-sheet";
import { FormField } from "@/shared/components/form-field";
import { SearchInput } from "@/shared/components/search-input";
import { Button } from "@/shared/components/ui/button";
import { useSheetAction } from "@/shared/hooks/use-sheet-action";
import { useAssignCourseMutation, useCourseSummariesQuery } from "../hooks/use-training";
import { plural } from "../lib/course-editor";
import { formatDate, todayIso } from "../lib/training-display";
import {
  TRAINING_OPEN_ASSIGNMENT_STATUSES,
  type TrainingAssignment,
  type TrainingCompetency,
  type TrainingPerson,
} from "../types";

type TrainingAssignCourseSheetProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  people: TrainingPerson[];
  competencies: TrainingCompetency[];
  /** Every assignment, to show who already has the course open. */
  assignments: TrainingAssignment[];
  missingDueDays: number;
  /** From a session: the course and attendees, preselected. */
  initialCid?: string;
  initialPersonIds?: string[];
  sessionId?: string | null;
};

function addDaysIso(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Assign one course to the people chosen, with a due date. */
export function TrainingAssignCourseSheet({
  open,
  onOpenChange,
  people,
  competencies,
  assignments,
  missingDueDays,
  initialCid,
  initialPersonIds,
  sessionId,
}: TrainingAssignCourseSheetProps) {
  const assignMutation = useAssignCourseMutation();
  const summariesQuery = useCourseSummariesQuery();
  const action = useSheetAction();

  const [cid, setCid] = useState("");
  const [due, setDue] = useState("");
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!open) return;
    setCid(initialCid ?? "");
    setDue("");
    setSearch("");
    setPicked(new Set(initialPersonIds ?? []));
  }, [open, initialCid, initialPersonIds]);

  const courses = useMemo(
    () =>
      competencies
        .filter((c) => !c.archived)
        .sort((a, b) => a.name.localeCompare(b.name)),
    [competencies]
  );
  const published = useMemo(
    () => new Set((summariesQuery.data ?? []).filter((s) => s.published).map((s) => s.cid)),
    [summariesQuery.data]
  );

  const active = useMemo(
    () =>
      people
        .filter((p) => p.status !== "Leaver")
        .sort((a, b) => a.name.localeCompare(b.name)),
    [people]
  );

  /** People who already have this course open: assigning again would be skipped. */
  const alreadyOpen = useMemo(
    () =>
      new Set(
        assignments
          .filter((a) => a.cid === cid && TRAINING_OPEN_ASSIGNMENT_STATUSES.includes(a.status))
          .map((a) => a.personId)
      ),
    [assignments, cid]
  );

  const q = search.trim().toLowerCase();
  const shown = active.filter(
    (p) =>
      !q ||
      p.name.toLowerCase().includes(q) ||
      p.site.toLowerCase().includes(q) ||
      p.company.toLowerCase().includes(q)
  );
  const choosable = shown.filter((p) => !alreadyOpen.has(p.id));
  const chosen = [...picked].filter((id) => !alreadyOpen.has(id) && active.some((p) => p.id === id));
  const allShownPicked = choosable.length > 0 && choosable.every((p) => picked.has(p.id));

  function toggle(id: string) {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleShown() {
    setPicked((prev) => {
      const next = new Set(prev);
      for (const p of choosable) {
        if (allShownPicked) next.delete(p.id);
        else next.add(p.id);
      }
      return next;
    });
  }

  const today = todayIso();
  const course = courses.find((c) => c.id === cid);
  const canSubmit = Boolean(course) && chosen.length > 0 && (!due || due >= today);

  async function handleAssign() {
    if (!course || !canSubmit) return;
    const dueDate = due || addDaysIso(missingDueDays);
    await action.run("training.assign", {
      save: () =>
        assignMutation.mutateAsync({
          personIds: chosen,
          cid: course.id,
          due: due || undefined,
          sessionId: sessionId ?? undefined,
        }),
      record: { name: course.name },
      fromSaved: (r) => ({
        created: plural(r.created, "person", "people"),
        due: formatDate(r.assignments[0]?.due ?? dueDate),
        skipped: r.skipped ? plural(r.skipped, "person", "people") : undefined,
        course: r.kind === "course",
        evidence: r.kind === "evidence",
        notified: r.withAccount ? plural(r.withAccount, "person", "people") : undefined,
      }),
      subtitle: course.name,
      close: () => onOpenChange(false),
      stay: true,
      errorMessage: "Unable to assign the course",
    });
  }

  return (
    <AppSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Assign course"
      description="Choose the course, the people and when it is due."
      className="sm:max-w-xl"
      footer={
        <div className="flex w-full flex-wrap items-center gap-2">
          <Button
            type="button"
            disabled={!canSubmit || assignMutation.isPending || action.pending}
            onClick={() => void handleAssign()}
          >
            {assignMutation.isPending ? <Loader2 className="size-3.5 animate-spin" /> : null}
            {chosen.length ? `Assign to ${plural(chosen.length, "person", "people")}` : "Assign"}
          </Button>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
        </div>
      }
    >
      <div className="space-y-5">
        <FormField
          label="Course"
          htmlFor="assign-course"
          required
          description={
            course
              ? published.has(course.id)
                ? "Online course: they take it in iMS OS and a pass writes the record."
                : "No published content yet: they complete it with a certificate or by attending a session."
              : undefined
          }
        >
          <select
            id="assign-course"
            className="ims-field"
            value={cid}
            onChange={(e) => setCid(e.target.value)}
          >
            <option value="">Choose a course…</option>
            {courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {published.has(c.id) ? " · online" : ""}
              </option>
            ))}
          </select>
        </FormField>

        <FormField
          label="Due date"
          htmlFor="assign-due"
          description={`Leave empty for ${plural(missingDueDays, "day")} from today (${formatDate(
            addDaysIso(missingDueDays)
          )}).`}
        >
          <input
            id="assign-due"
            type="date"
            className="ims-field"
            min={today}
            value={due}
            onChange={(e) => setDue(e.target.value)}
          />
        </FormField>

        <div className="space-y-2">
          <div className="flex items-end justify-between gap-3">
            <div>
              <div className="ims-text-label">People</div>
              <p className="ims-text-meta">
                {chosen.length ? `${chosen.length} chosen` : "Active and pre-start people"}
              </p>
            </div>
            {choosable.length ? (
              <Button type="button" variant="ghost" size="sm" onClick={toggleShown}>
                {allShownPicked ? "Clear shown" : "Select all shown"}
              </Button>
            ) : null}
          </div>
          <SearchInput
            placeholder="Search name, site, company…"
            aria-label="Search people"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <div className="max-h-[22rem] divide-y divide-border-subtle overflow-y-auto rounded-lg border border-border-subtle">
            {shown.length === 0 ? (
              <p className="px-3 py-6 text-center text-sm text-muted-foreground">
                {active.length ? "Nobody matches your search." : "Add people to the training matrix first."}
              </p>
            ) : (
              shown.map((p) => {
                const has = alreadyOpen.has(p.id);
                return (
                  <label
                    key={p.id}
                    className={
                      has
                        ? "flex items-center gap-3 px-3 py-2 text-sm text-muted-foreground"
                        : "flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-muted/40"
                    }
                  >
                    <input
                      type="checkbox"
                      checked={has || picked.has(p.id)}
                      disabled={has}
                      onChange={() => toggle(p.id)}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium text-foreground">{p.name}</span>
                      <span className="ims-text-meta block truncate">
                        {[p.site, p.external ? p.company || "External" : null, p.status === "Pre-start" ? "Pre-start" : null]
                          .filter(Boolean)
                          .join(" · ") || "—"}
                      </span>
                    </span>
                    {has ? <span className="text-xs">Already assigned</span> : null}
                  </label>
                );
              })
            )}
          </div>
        </div>
      </div>
    </AppSheet>
  );
}
