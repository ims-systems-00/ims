import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, BookOpen, Library, Loader2, Plus, ShieldCheck } from "lucide-react";
import { AppSheet } from "@/shared/components/app-sheet";
import { EmptyState } from "@/shared/components/empty-state";
import { FormField, FormSection } from "@/shared/components/form-field";
import { PageLoader } from "@/shared/components/ims-loader";
import { StatusBadge } from "@/shared/components/status-badge";
import { Button } from "@/shared/components/ui/button";
import { useSheetAction } from "@/shared/hooks/use-sheet-action";
import {
  useAdoptLibraryCourseMutation,
  useTrainingLibraryQuery,
  useUpdateLibraryCourseMutation,
} from "../hooks/use-training";
import { moveItem, newModule, plural, toDraftInput } from "../lib/course-editor";
import { formatDate } from "../lib/training-display";
import type {
  TrainingCompetency,
  TrainingCourseModule,
  TrainingCourseSummary,
  TrainingLibraryCourse,
} from "../types";
import { CourseModuleEditor } from "./course-module-editor";

type TrainingLibrarySheetProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  competencies: TrainingCompetency[];
  summaries: TrainingCourseSummary[];
  canEdit: boolean;
  /** After adopting: open the course's content (one sheet at a time). */
  onOpenContent?: (cid: string) => void;
};

/** Target choices besides a course id: the matching course, or a new one. */
const MATCH = "";
const NEW = "__new";

const STATUS_BADGE: Record<
  TrainingLibraryCourse["status"],
  { label: string; tone: "neutral" | "success" | "warning" | "info" } | null
> = {
  available: null,
  adopted: { label: "Adopted", tone: "success" },
  "update-available": { label: "Update available", tone: "info" },
  "has-own-content": { label: "Own content", tone: "neutral" },
};

/**
 * The iMS standard library: reviewed courses an organisation adopts onto its
 * course catalogue, with its own section added after the locked iMS content.
 */
export function TrainingLibrarySheet({
  open,
  onOpenChange,
  competencies,
  summaries,
  canEdit,
  onOpenContent,
}: TrainingLibrarySheetProps) {
  const libraryQuery = useTrainingLibraryQuery(open);
  const adoptMutation = useAdoptLibraryCourseMutation();
  const updateMutation = useUpdateLibraryCourseMutation();
  const action = useSheetAction();

  const [adopting, setAdopting] = useState<TrainingLibraryCourse | null>(null);
  const [target, setTarget] = useState("");
  const [passMark, setPassMark] = useState("");
  const [own, setOwn] = useState<TrainingCourseModule[]>([]);

  useEffect(() => {
    if (!open) setAdopting(null);
  }, [open]);

  function startAdopt(c: TrainingLibraryCourse) {
    setAdopting(c);
    setTarget(c.status === "available" && c.course ? MATCH : NEW);
    setPassMark(String(c.passMark));
    setOwn([]);
  }

  /** Courses with no content of their own, which a library course can attach to. */
  const freeCourses = useMemo(() => {
    const withContent = new Set(summaries.map((s) => s.cid));
    return competencies
      .filter((c) => !c.archived && !withContent.has(c.id))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [competencies, summaries]);

  const library = libraryQuery.data;
  const courses = library?.courses ?? [];
  const pending = adoptMutation.isPending || updateMutation.isPending || action.pending;

  const mark = Number(passMark);
  const markOk = adopting
    ? Number.isInteger(mark) && mark >= adopting.passMark && mark <= 100
    : false;
  const ownOk = own.every((m) => m.title.trim());
  const targetName = !adopting
    ? ""
    : target === NEW
      ? `a new course, "${adopting.title}"`
      : target === MATCH
        ? adopting.course ?? ""
        : freeCourses.find((c) => c.id === target)?.name ?? "";

  async function handleAdopt() {
    if (!adopting || !markOk || !ownOk) return;
    const c = adopting;
    const orgSection = toDraftInput({
      title: "",
      basis: "",
      source: "org",
      modules: own,
      assessment: null,
    }).modules.map(({ id: _id, ...rest }) => rest);
    await action.run("training.library.adopt", {
      record: { name: c.title, course: targetName },
      save: () =>
        adoptMutation.mutateAsync({
          key: c.key,
          body: {
            cid: target && target !== NEW ? target : undefined,
            newCourse: target === NEW || undefined,
            passMark: mark > c.passMark ? mark : undefined,
            orgSection,
          },
        }),
      fromSaved: (r) => {
        const a = r.content.assessment;
        return {
          course: r.competency.name,
          version: r.content.version,
          created: r.created,
          modules: plural(r.content.modules.length, "module"),
          passMark: a?.passMark ?? c.passMark,
          own: orgSection.length ? plural(orgSection.length, "module") : undefined,
        };
      },
      subtitle: `iMS standard library · v${c.version}`,
      close: () => onOpenChange(false),
      errorMessage: "Unable to adopt the course",
    });
  }

  async function handleUpdate(c: TrainingLibraryCourse) {
    await action.run("training.library.update", {
      record: { name: c.title, version: c.version, course: c.course ?? c.title },
      save: () => updateMutation.mutateAsync(c.key),
      fromSaved: (r) => ({
        course: r.competency.name,
        version: c.version,
        from: r.fromLibraryVersion ?? undefined,
        previous: r.previousVersion ?? undefined,
      }),
      subtitle: c.title,
      close: () => onOpenChange(false),
      errorMessage: "Unable to update the course",
    });
  }

  const adoptFooter = adopting ? (
    <div className="flex w-full flex-wrap items-center gap-2">
      <Button
        type="button"
        disabled={!markOk || !ownOk || pending}
        onClick={() => void handleAdopt()}
      >
        {adoptMutation.isPending ? <Loader2 className="size-3.5 animate-spin" /> : null}
        Adopt and publish
      </Button>
      <Button type="button" variant="outline" disabled={pending} onClick={() => setAdopting(null)}>
        Back
      </Button>
    </div>
  ) : undefined;

  return (
    <AppSheet
      open={open}
      onOpenChange={onOpenChange}
      title={adopting ? `Adopt ${adopting.title}` : "iMS standard library"}
      description={
        adopting
          ? "The iMS modules and questions are published as they are and stay locked. Add your own section for local rules, contacts and procedures."
          : "Ready-made courses, reviewed by a competent person. Adopt one to publish it on your course, then add your own section."
      }
      className="sm:max-w-2xl"
      footer={adoptFooter}
    >
      {libraryQuery.isLoading ? <PageLoader label="Loading library…" compact className="py-8" /> : null}

      {library?.preview ? (
        <div className="mb-4 rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-sm">
          <div className="font-medium">Preview: not yet reviewed</div>
          <p className="text-muted-foreground">
            This server shows library courses before review, for checking only. Live servers offer
            a course only once a competent person has signed it off.
          </p>
        </div>
      ) : null}

      {!adopting && library ? (
        courses.length === 0 ? (
          <EmptyState
            icon={<Library />}
            title="No standard courses yet"
            description="Courses appear here once they have been reviewed by a competent person."
            className="py-8"
          />
        ) : (
          <div className="divide-y divide-border-subtle rounded-xl border border-border-subtle bg-card">
            {courses.map((c) => (
              <LibraryRow
                key={c.key}
                course={c}
                canEdit={canEdit}
                pending={pending}
                onAdopt={() => startAdopt(c)}
                onUpdate={() => void handleUpdate(c)}
                onOpen={c.cid && onOpenContent ? () => onOpenContent(c.cid!) : undefined}
              />
            ))}
          </div>
        )
      ) : null}

      {adopting ? (
        <div className="space-y-6">
          <button
            type="button"
            className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
            onClick={() => setAdopting(null)}
            disabled={pending}
          >
            <ArrowLeft className="size-3.5" /> All standard courses
          </button>

          <div className="rounded-xl border border-border-subtle bg-card px-4 py-3">
            <div className="text-sm font-medium">{adopting.title}</div>
            <div className="ims-text-meta mt-0.5">{metaLine(adopting)}</div>
            {adopting.basis ? <div className="ims-text-meta mt-0.5">{adopting.basis}</div> : null}
            {adopting.practical ? (
              <p className="mt-2 text-sm text-muted-foreground">
                <span className="font-medium text-foreground">Practical: </span>
                {adopting.practical}
              </p>
            ) : null}
          </div>

          <FormSection title="Where it goes">
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField
                label="Course"
                htmlFor="library-target"
                description={
                  target === NEW
                    ? "A new course is added to your catalogue, with assessment as evidence. Add it to a role to make it required."
                    : "The course keeps its name, renewal and roles; this becomes its content."
                }
              >
                <select
                  id="library-target"
                  className="ims-field"
                  value={target}
                  disabled={pending}
                  onChange={(e) => setTarget(e.target.value)}
                >
                  {adopting.status === "available" && adopting.course ? (
                    <option value={MATCH}>{adopting.course}</option>
                  ) : null}
                  {freeCourses
                    .filter((c) => c.id !== adopting.cid)
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  <option value={NEW}>New course: {adopting.title}</option>
                </select>
              </FormField>
              <FormField
                label="Pass mark (%)"
                htmlFor="library-pass"
                description={`The standard is ${adopting.passMark}%. You can raise it, not lower it.`}
                error={passMark && !markOk ? `Between ${adopting.passMark} and 100` : undefined}
              >
                <input
                  id="library-pass"
                  type="number"
                  className="ims-field"
                  min={adopting.passMark}
                  max={100}
                  value={passMark}
                  disabled={pending}
                  onChange={(e) => setPassMark(e.target.value)}
                />
              </FormField>
            </div>
          </FormSection>

          <FormSection
            title="Your own section"
            description="Optional. Shown after the iMS content: your policy, site rules, emergency contacts or procedures. You can also add it later."
          >
            {own.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border-subtle px-3 py-4 text-center text-sm text-muted-foreground">
                No modules of your own yet.
              </p>
            ) : (
              <div className="divide-y divide-border-subtle rounded-xl border border-border-subtle bg-card">
                {own.map((m, i) => (
                  <CourseModuleEditor
                    key={m.id}
                    module={m}
                    index={i}
                    count={own.length}
                    disabled={pending}
                    onChange={(p) => setOwn((list) => list.map((x) => (x.id === m.id ? { ...x, ...p } : x)))}
                    onMove={(to) => setOwn((list) => moveItem(list, i, to))}
                    onRemove={() => setOwn((list) => list.filter((x) => x.id !== m.id))}
                  />
                ))}
              </div>
            )}
            {!ownOk ? <p className="text-sm text-destructive">Give each of your modules a title.</p> : null}
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={pending || own.length >= 20}
              onClick={() => setOwn((list) => [...list, newModule()])}
            >
              <Plus className="size-3.5" /> Add module
            </Button>
          </FormSection>
        </div>
      ) : null}
    </AppSheet>
  );
}

function metaLine(c: TrainingLibraryCourse): string {
  return [
    c.standard,
    `about ${c.minutes} min`,
    plural(c.modules, "module"),
    `${plural(c.questions, "question")}, pass ${c.passMark}%`,
    c.months ? `renews ${c.months === 12 ? "yearly" : `every ${c.months} months`}` : "no renewal",
  ]
    .filter(Boolean)
    .join(" · ");
}

function LibraryRow({
  course: c,
  canEdit,
  pending,
  onAdopt,
  onUpdate,
  onOpen,
}: {
  course: TrainingLibraryCourse;
  canEdit: boolean;
  pending: boolean;
  onAdopt: () => void;
  onUpdate: () => void;
  onOpen?: () => void;
}) {
  const badge = STATUS_BADGE[c.status];
  const where =
    c.status === "adopted" || c.status === "update-available"
      ? `On ${c.course ?? "your course"}, library version ${c.adoptedVersion ?? "?"}`
      : c.status === "has-own-content"
        ? `${c.course} already has its own content. Adopt onto another course, or keep yours.`
        : c.course
          ? `Attaches to ${c.course}`
          : "Adds a new course to your catalogue";
  return (
    <div className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-start">
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <BookOpen className="size-4 shrink-0 text-muted-foreground" />
          <span className="font-medium">{c.title}</span>
          {badge ? <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge> : null}
        </div>
        <div className="ims-text-meta">{metaLine(c)}</div>
        <div className="text-sm text-muted-foreground">{where}</div>
        {c.review ? (
          <div className="ims-text-meta inline-flex items-center gap-1">
            <ShieldCheck className="size-3.5" />
            Reviewed by {c.review.reviewedBy}, {c.review.role}, {formatDate(c.review.reviewedOn)}
          </div>
        ) : null}
      </div>
      <div className="flex shrink-0 gap-2">
        {c.status === "update-available" && canEdit ? (
          <Button type="button" size="sm" disabled={pending} onClick={onUpdate}>
            Update to v{c.version}
          </Button>
        ) : null}
        {(c.status === "adopted" || c.status === "update-available") && onOpen ? (
          <Button type="button" size="sm" variant="outline" disabled={pending} onClick={onOpen}>
            Open
          </Button>
        ) : null}
        {(c.status === "available" || c.status === "has-own-content") && canEdit ? (
          <Button
            type="button"
            size="sm"
            variant={c.status === "available" ? "default" : "outline"}
            disabled={pending}
            onClick={onAdopt}
          >
            Adopt
          </Button>
        ) : null}
      </div>
    </div>
  );
}
