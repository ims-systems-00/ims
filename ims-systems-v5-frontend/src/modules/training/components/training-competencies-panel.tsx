import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Library, Plus } from "lucide-react";
import { EmptyState } from "@/shared/components/empty-state";
import { EntityTableRow } from "@/shared/components/entity-table-row";
import { Button } from "@/shared/components/ui/button";
import { StatusBadge } from "@/shared/components/status-badge";
import {
  useCompetenciesQuery,
  useCourseSummariesQuery,
  useTrainingLibraryQuery,
} from "../hooks/use-training";
import { plural } from "../lib/course-editor";
import { formatInterval } from "../lib/training-display";
import type { TrainingCourseSummary } from "../types";
import { TrainingCourseContentSheet } from "./training-course-content-sheet";
import { TrainingLibrarySheet } from "./training-library-sheet";
import {
  TrainingCourseSheet,
  type TrainingCourseSheetMode,
} from "./training-course-sheet";
import { PageLoader } from "@/shared/components/ims-loader";

type TrainingCompetenciesPanelProps = {
  canEdit?: boolean;
};

export function TrainingCompetenciesPanel({
  canEdit = true,
}: TrainingCompetenciesPanelProps) {
  const [showArchived, setShowArchived] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetMode, setSheetMode] = useState<TrainingCourseSheetMode>("create");
  const [courseId, setCourseId] = useState<string | null>(null);
  const [contentFor, setContentFor] = useState<string | null>(null);
  const [libraryOpen, setLibraryOpen] = useState(false);

  const compsQuery = useCompetenciesQuery();
  const summariesQuery = useCourseSummariesQuery();
  // The iMS standard library: offered only once it has reviewed courses.
  const libraryQuery = useTrainingLibraryQuery(canEdit);
  const libraryCount = libraryQuery.data?.courses.length ?? 0;
  const summaries = new Map(
    (summariesQuery.data ?? []).map((s) => [s.cid, s] as const)
  );
  // Links (ALICE's course drafts): `createCourse=1`, or `course=<id>` with `edit=1`.
  const [searchParams, setSearchParams] = useSearchParams();
  const linkCreate = searchParams.get("createCourse") === "1";
  const linkCourse = searchParams.get("course");
  const linkEdit = searchParams.get("edit") === "1";
  useEffect(() => {
    if (!linkCreate && !linkCourse) return;
    if (linkCreate) {
      setCourseId(null);
      setSheetMode("create");
    } else {
      setCourseId(linkCourse);
      setSheetMode(linkEdit && canEdit ? "edit" : "view");
    }
    setSheetOpen(true);
    const params = new URLSearchParams(searchParams);
    params.delete("createCourse");
    params.delete("course");
    params.delete("edit");
    setSearchParams(params, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkCreate, linkCourse, linkEdit]);
  const all = compsQuery.data ?? [];
  const comps = all.filter((c) => (showArchived ? true : !c.archived));

  function openCreate() {
    setCourseId(null);
    setSheetMode("create");
    setSheetOpen(true);
  }

  /** One sheet at a time: the course sheet closes as the content editor opens. */
  function openContent(id: string) {
    setSheetOpen(false);
    setLibraryOpen(false);
    setContentFor(id);
  }

  function openCourse(id: string) {
    setCourseId(id);
    setSheetMode("view");
    setSheetOpen(true);
  }

  if (compsQuery.isLoading) {
    return (
      <PageLoader label="Loading competencies…" />
    );
  }

  return (
    <div className="space-y-4">
      <div className="ims-toolbar flex-wrap">
        <div className="flex-1">
          <h2 className="text-lg font-semibold tracking-tight">Courses</h2>
          <p className="text-sm text-muted-foreground">
            Competency catalogue — courses, certificates, licences and policy
            acknowledgements. New courses appear on the matrix once assigned to
            a role.
          </p>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={showArchived}
            onChange={(e) => setShowArchived(e.target.checked)}
          />
          Show archived
        </label>
        {canEdit && libraryCount > 0 ? (
          <Button type="button" size="sm" variant="outline" onClick={() => setLibraryOpen(true)}>
            <Library className="size-3.5" /> Standard library
          </Button>
        ) : null}
        {canEdit ? (
          <Button type="button" size="sm" onClick={openCreate}>
            <Plus className="size-3.5" /> Add course
          </Button>
        ) : null}
      </div>

      {comps.length === 0 ? (
        <EmptyState
          title="No courses yet"
          description="Add a course here, or bootstrap the default catalogue from Settings."
        />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border-subtle">
          <table className="ims-table w-full">
            <thead>
              <tr>
                <th>Name</th>
                <th>Renewal</th>
                <th>Evidence</th>
                <th>Content</th>
                <th>Basis</th>
              </tr>
            </thead>
            <tbody>
              {comps.map((c) => (
                <EntityTableRow
                  key={c.id}
                  onOpen={() => openCourse(c.id)}
                >
                  <td>
                    <div className="font-medium">
                      {c.name}
                      {c.archived ? (
                        <span className="ims-text-meta ml-1">archived</span>
                      ) : null}
                    </div>
                  </td>
                  <td>{formatInterval(c.months)}</td>
                  <td>{c.evidence}</td>
                  <td>
                    <CourseContentCell summary={summaries.get(c.id)} />
                  </td>
                  <td className="text-sm text-muted-foreground">
                    {c.basis || "—"}
                  </td>
                </EntityTableRow>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <TrainingCourseSheet
        open={sheetOpen}
        mode={sheetMode}
        courseId={courseId}
        onOpenChange={setSheetOpen}
        onModeChange={setSheetMode}
        canEdit={canEdit}
        contentSummary={courseId ? summaries.get(courseId) : undefined}
        onOpenContent={openContent}
      />

      <TrainingLibrarySheet
        open={libraryOpen}
        onOpenChange={setLibraryOpen}
        competencies={all}
        summaries={summariesQuery.data ?? []}
        canEdit={canEdit}
        onOpenContent={openContent}
      />

      <TrainingCourseContentSheet
        open={!!contentFor}
        onOpenChange={(open) => {
          if (!open) setContentFor(null);
        }}
        course={all.find((c) => c.id === contentFor) ?? null}
      />
    </div>
  );
}

/** Content column: the live version and its assessment, or that a draft waits. */
function CourseContentCell({ summary }: { summary?: TrainingCourseSummary }) {
  if (!summary) return <span className="text-sm text-muted-foreground">—</span>;
  const p = summary.published;
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-sm">
      {p ? (
        <span>
          v{p.version} · {plural(p.modules, "module")}
          {p.questions ? ` · ${plural(p.questions, "question")}, pass ${p.passMark}%` : ""}
        </span>
      ) : null}
      {summary.hasDraft ? <StatusBadge tone="warning">Draft</StatusBadge> : null}
    </div>
  );
}
