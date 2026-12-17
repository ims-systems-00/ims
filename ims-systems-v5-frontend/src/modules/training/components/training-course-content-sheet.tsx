import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, BookOpen, Loader2, Plus } from "lucide-react";
import { AppSheet } from "@/shared/components/app-sheet";
import { askConfirm } from "@/shared/components/confirm-store";
import { EmptyState } from "@/shared/components/empty-state";
import { FormField, FormSection } from "@/shared/components/form-field";
import { PageLoader } from "@/shared/components/ims-loader";
import { StatusBadge } from "@/shared/components/status-badge";
import { Button } from "@/shared/components/ui/button";
import { useSheetAction } from "@/shared/hooks/use-sheet-action";
import { notify } from "@/shared/lib/toast";
import {
  useCourseContentQuery,
  useDiscardCourseDraftMutation,
  usePublishCourseMutation,
  useSaveCourseDraftMutation,
} from "../hooks/use-training";
import {
  editorStateFrom,
  MODULE_TYPE_META,
  moveItem,
  newAssessment,
  newModule,
  newQuestion,
  plural,
  sameEditorState,
  toDraftInput,
  totalMinutes,
  type CourseEditorState,
} from "../lib/course-editor";
import { formatDate } from "../lib/training-display";
import type {
  DraftQuestionsResult,
  TrainingCompetency,
  TrainingCourseContent,
  TrainingCourseLearnerView,
  TrainingCourseModule,
  TrainingCourseQuestion,
} from "../types";
import { CourseModuleEditor } from "./course-module-editor";
import { CourseQuestionEditor } from "./course-question-editor";
import { CourseQuestionDraftPanel } from "./course-question-draft-panel";

type TrainingCourseContentSheetProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  course: TrainingCompetency | null;
};

function isFullContent(
  c: TrainingCourseContent | TrainingCourseLearnerView | null
): c is TrainingCourseContent {
  return !!c && (!c.assessment || "questions" in c.assessment);
}

/**
 * Course content for one competency: modules and a scored assessment.
 * Save a draft as often as you like; Publish makes it the next live version.
 */
export function TrainingCourseContentSheet({
  open,
  onOpenChange,
  course,
}: TrainingCourseContentSheetProps) {
  const cid = course?.id ?? "";
  const contentQuery = useCourseContentQuery(open ? cid : null);
  const saveMutation = useSaveCourseDraftMutation(cid);
  const discardMutation = useDiscardCourseDraftMutation(cid);
  const publishMutation = usePublishCourseMutation(cid);
  const action = useSheetAction();

  const view = contentQuery.data;
  const live = view?.published ?? null;
  const liveFull = isFullContent(live) ? live : null;
  const canManage = view?.canManage ?? false;
  const latestVersion = view?.versions[0]?.version ?? 0;

  const [state, setState] = useState<CourseEditorState | null>(null);
  const [baseline, setBaseline] = useState<CourseEditorState | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  /** Questions ALICE drafted in this sitting: marked until the sheet closes. */
  const [aliceIds, setAliceIds] = useState<Set<string>>(new Set());
  const loadedFor = useRef<string | null>(null);

  // Load once per opening: later refetches must not overwrite unsaved edits.
  useEffect(() => {
    if (!open) {
      loadedFor.current = null;
      setState(null);
      setBaseline(null);
      setProblems([]);
      setAliceIds(new Set());
      return;
    }
    if (!view || !course || loadedFor.current === cid) return;
    loadedFor.current = cid;
    const start = editorStateFrom(view.draft ?? liveFull, {
      title: course.name,
      basis: course.basis ?? "",
    });
    setState(start);
    setBaseline(start);
    setProblems(view.draftErrors);
  }, [open, view, course, cid, liveFull]);

  const dirty = !!state && !!baseline && !sameEditorState(state, baseline);
  const hasDraft = !!view?.draft;
  const pending =
    saveMutation.isPending || discardMutation.isPending || publishMutation.isPending || action.pending;

  const minutes = useMemo(() => totalMinutes(state?.modules ?? []), [state]);

  function patch(next: Partial<CourseEditorState>) {
    setState((s) => (s ? { ...s, ...next } : s));
  }

  function patchModule(id: string, p: Partial<TrainingCourseModule>) {
    setState((s) =>
      s ? { ...s, modules: s.modules.map((m) => (m.id === id ? { ...m, ...p } : m)) } : s
    );
  }

  function patchQuestion(id: string, p: Partial<TrainingCourseQuestion>) {
    setState((s) =>
      s?.assessment
        ? {
            ...s,
            assessment: {
              ...s.assessment,
              questions: s.assessment.questions.map((q) => (q.id === id ? { ...q, ...p } : q)),
            },
          }
        : s
    );
  }

  async function saveDraft(): Promise<string[] | null> {
    if (!state) return null;
    try {
      const res = await saveMutation.mutateAsync(toDraftInput(state));
      const saved = editorStateFrom(res.draft, { title: course?.name ?? "", basis: "" });
      setState(saved);
      setBaseline(saved);
      setProblems(res.errors);
      return res.errors;
    } catch (error) {
      notify.fromError(error, "Unable to save the draft");
      return null;
    }
  }

  /** ALICE reads the saved course: save unsaved edits first. */
  async function saveBeforeDraft(): Promise<boolean> {
    if (!dirty && hasDraft) return true;
    return (await saveDraft()) !== null;
  }

  function addDrafted(drafted: DraftQuestionsResult["questions"]) {
    const added = drafted.map((d) => ({ ...newQuestion(), q: d.q, opts: d.opts, a: d.a, why: d.why }));
    setState((s) =>
      s?.assessment ? { ...s, assessment: { ...s.assessment, questions: [...s.assessment.questions, ...added] } } : s
    );
    setAliceIds((prev) => new Set([...prev, ...added.map((q) => q.id)]));
  }

  async function handleSave() {
    const errors = await saveDraft();
    if (errors === null) return;
    notify.success(
      errors.length
        ? `Draft saved. ${plural(errors.length, "thing")} to finish before publishing`
        : "Draft saved. Ready to publish"
    );
  }

  async function handlePublish() {
    if (!course || !state) return;
    const version = latestVersion + 1;
    await action.run("training.course.publish", {
      record: { name: course.name, version },
      save: async () => {
        if (dirty || !hasDraft) {
          const errors = await saveDraft();
          if (errors === null) throw new Error("The draft could not be saved");
          if (errors.length) {
            throw new Error(`Fix ${plural(errors.length, "thing")} before publishing`);
          }
        }
        return publishMutation.mutateAsync();
      },
      fromSaved: (saved) => {
        const c = saved.content;
        const mins = totalMinutes(c.modules);
        const a = c.assessment;
        return {
          version: c.version,
          modules: plural(c.modules.length, "module"),
          minutes: mins ? `${mins} minutes` : undefined,
          assessment: a
            ? `${plural(a.questions.length, "question")}, pass mark ${a.passMark}%, ${plural(a.attempts, "attempt")}`
            : undefined,
          previous: saved.previousVersion ?? undefined,
        };
      },
      subtitle: course.name,
      close: () => onOpenChange(false),
      errorMessage: "Unable to publish the course",
    });
  }

  async function handleDiscard() {
    const ok = await askConfirm({
      title: "Discard this draft?",
      description: liveFull
        ? `Your changes are removed. Version ${liveFull.version} stays live.`
        : "Your changes are removed. Nothing has been published yet.",
      confirmLabel: "Discard draft",
      tone: "danger",
    });
    if (!ok || !course) return;
    try {
      await discardMutation.mutateAsync();
      const start = editorStateFrom(liveFull, { title: course.name, basis: course.basis ?? "" });
      setState(start);
      setBaseline(start);
      setProblems([]);
      notify.success("Draft discarded");
    } catch (error) {
      notify.fromError(error, "Unable to discard the draft");
    }
  }

  async function handleOpenChange(next: boolean) {
    if (!next && dirty) {
      const ok = await askConfirm({
        title: "Close without saving?",
        description: "Your unsaved changes to this course will be lost.",
        confirmLabel: "Close without saving",
        tone: "danger",
      });
      if (!ok) return;
    }
    onOpenChange(next);
  }

  const statusLine = live
    ? `Version ${live.version} live${live.publishedAt ? ` since ${formatDate(live.publishedAt)}` : ""}${live.publishedBy ? ` · ${live.publishedBy}` : ""}`
    : "Not published yet";

  return (
    <AppSheet
      open={open}
      onOpenChange={(next) => void handleOpenChange(next)}
      title={course ? `Course content · ${course.name}` : "Course content"}
      description={view ? statusLine : undefined}
      className="sm:max-w-3xl"
      footer={
        canManage && state ? (
          <div className="flex w-full flex-wrap items-center gap-2">
            <Button type="button" disabled={pending} onClick={() => void handlePublish()}>
              {publishMutation.isPending || action.pending ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : null}
              Publish version {latestVersion + 1}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={pending || (!dirty && hasDraft)}
              onClick={() => void handleSave()}
            >
              {saveMutation.isPending ? <Loader2 className="size-3.5 animate-spin" /> : null}
              Save draft
            </Button>
            {hasDraft ? (
              <Button
                type="button"
                variant="ghost"
                disabled={pending}
                onClick={() => void handleDiscard()}
              >
                Discard draft
              </Button>
            ) : null}
            <span className="ml-auto text-xs text-muted-foreground">
              {dirty ? "Unsaved changes" : hasDraft ? "Draft saved" : ""}
            </span>
          </div>
        ) : undefined
      }
    >
      {contentQuery.isLoading ? <PageLoader label="Loading course…" compact className="py-8" /> : null}

      {view && !canManage ? <ReadOnlyCourse content={live} /> : null}

      {view && canManage && state ? (
        <div className="space-y-6">
          {state.source === "library" ? (
            <p className="rounded-lg border border-border-subtle bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
              This course comes from the iMS standard library. Locked modules and questions can't be
              changed; add your own for local rules, and you can raise the pass mark.
            </p>
          ) : null}

          {problems.length ? (
            <div className="rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-sm">
              <div className="flex items-center gap-2 font-medium">
                <AlertTriangle className="size-4 text-warning" />
                Before you can publish
              </div>
              <ul className="mt-1 list-disc space-y-0.5 pl-6 text-muted-foreground">
                {problems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            </div>
          ) : null}

          <FormSection title="Course">
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label="Title">
                <input
                  className="ims-field"
                  value={state.title}
                  disabled={pending}
                  maxLength={200}
                  onChange={(e) => patch({ title: e.target.value })}
                />
              </FormField>
              <FormField label="Basis (law or clause)">
                <input
                  className="ims-field"
                  value={state.basis}
                  disabled={pending}
                  maxLength={500}
                  onChange={(e) => patch({ basis: e.target.value })}
                />
              </FormField>
            </div>
          </FormSection>

          <FormSection
            title="Modules"
            description={
              state.modules.length
                ? `${plural(state.modules.length, "module")}${minutes ? ` · about ${minutes} min` : ""}. Learners work through them in this order.`
                : "What the learner reads, watches or checks before the assessment."
            }
          >
            {state.modules.length === 0 ? (
              <EmptyState
                icon={<BookOpen />}
                title="No modules yet"
                description="Add the first module: slides, a document, a video, a link, a toolbox talk or a checklist."
                className="py-6"
              />
            ) : (
              <div className="divide-y divide-border-subtle rounded-xl border border-border-subtle bg-card">
                {state.modules.map((m, i) => (
                  <CourseModuleEditor
                    key={m.id}
                    module={m}
                    index={i}
                    count={state.modules.length}
                    disabled={pending}
                    onChange={(p) => patchModule(m.id, p)}
                    onMove={(to) => patch({ modules: moveItem(state.modules, i, to) })}
                    onRemove={() => patch({ modules: state.modules.filter((x) => x.id !== m.id) })}
                  />
                ))}
              </div>
            )}
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={pending || state.modules.length >= 30}
              onClick={() => patch({ modules: [...state.modules, newModule()] })}
            >
              <Plus className="size-3.5" /> Add module
            </Button>
          </FormSection>

          <FormSection
            title="Assessment"
            description="Scored on the server. Learners never see the answers before they pass or run out of attempts."
          >
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={!!state.assessment}
                disabled={pending || (state.assessment?.questions.some((q) => q.locked) ?? false)}
                onChange={(e) => patch({ assessment: e.target.checked ? newAssessment() : null })}
              />
              Include a scored assessment
            </label>

            {state.assessment ? (
              <>
                <div className="grid gap-3 sm:grid-cols-3">
                  <FormField label="Pass mark (%)">
                    <input
                      type="number"
                      min={1}
                      max={100}
                      className="ims-field"
                      value={state.assessment.passMark}
                      disabled={pending}
                      onChange={(e) =>
                        patch({ assessment: { ...state.assessment!, passMark: Number(e.target.value) || 0 } })
                      }
                    />
                  </FormField>
                  <FormField label="Attempts allowed">
                    <input
                      type="number"
                      min={1}
                      max={10}
                      className="ims-field"
                      value={state.assessment.attempts}
                      disabled={pending}
                      onChange={(e) =>
                        patch({ assessment: { ...state.assessment!, attempts: Number(e.target.value) || 0 } })
                      }
                    />
                  </FormField>
                  <FormField label="Time limit (min, 0 = none)">
                    <input
                      type="number"
                      min={0}
                      max={240}
                      className="ims-field"
                      value={state.assessment.timeLimitMin}
                      disabled={pending}
                      onChange={(e) =>
                        patch({ assessment: { ...state.assessment!, timeLimitMin: Number(e.target.value) || 0 } })
                      }
                    />
                  </FormField>
                </div>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={state.assessment.shuffle}
                    disabled={pending}
                    onChange={(e) =>
                      patch({ assessment: { ...state.assessment!, shuffle: e.target.checked } })
                    }
                  />
                  Shuffle questions and options for each attempt
                </label>

                {state.assessment.questions.length === 0 ? (
                  <EmptyState
                    title="No questions yet"
                    description="Add at least 3 questions. Each needs two or more options and one correct answer."
                    className="py-6"
                  />
                ) : (
                  <div className="divide-y divide-border-subtle rounded-xl border border-border-subtle bg-card">
                    {state.assessment.questions.map((q, i) => (
                      <CourseQuestionEditor
                        key={q.id}
                        question={q}
                        index={i}
                        disabled={pending}
                        aliceDraft={aliceIds.has(q.id)}
                        onChange={(p) => patchQuestion(q.id, p)}
                        onRemove={() =>
                          patch({
                            assessment: {
                              ...state.assessment!,
                              questions: state.assessment!.questions.filter((x) => x.id !== q.id),
                            },
                          })
                        }
                      />
                    ))}
                  </div>
                )}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={pending || state.assessment.questions.length >= 50}
                  onClick={() =>
                    patch({
                      assessment: {
                        ...state.assessment!,
                        questions: [...state.assessment!.questions, newQuestion()],
                      },
                    })
                  }
                >
                  <Plus className="size-3.5" /> Add question
                </Button>
                {course ? (
                  <CourseQuestionDraftPanel
                    cid={course.id}
                    modules={state.modules}
                    disabled={pending || state.assessment.questions.length >= 50}
                    beforeDraft={saveBeforeDraft}
                    onDrafted={addDrafted}
                  />
                ) : null}
              </>
            ) : null}
          </FormSection>
        </div>
      ) : null}
    </AppSheet>
  );
}

/** For people who can read training but not manage it: what the course contains, no questions. */
function ReadOnlyCourse({
  content,
}: {
  content: TrainingCourseContent | TrainingCourseLearnerView | null;
}) {
  if (!content) {
    return (
      <EmptyState
        icon={<BookOpen />}
        title="No course content yet"
        description="A training admin adds the modules and assessment for this course."
      />
    );
  }
  const a = content.assessment;
  const count = a ? ("questions" in a ? a.questions.length : a.count) : 0;
  return (
    <div className="space-y-4">
      <ol className="divide-y divide-border-subtle rounded-xl border border-border-subtle bg-card">
        {content.modules.map((m, i) => (
          <li key={m.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
            <span className="ims-text-meta w-5 text-right tabular-nums">{i + 1}</span>
            <span className="flex-1 font-medium">{m.title}</span>
            <StatusBadge tone="neutral">{MODULE_TYPE_META[m.type].label}</StatusBadge>
            {m.minutes ? <span className="ims-text-meta">{m.minutes} min</span> : null}
          </li>
        ))}
      </ol>
      {a ? (
        <p className="text-sm text-muted-foreground">
          Assessment: {plural(count, "question")}, pass mark {a.passMark}%, {plural(a.attempts, "attempt")}
          {a.timeLimitMin ? `, ${a.timeLimitMin} minute limit` : ""}.
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">No scored assessment.</p>
      )}
    </div>
  );
}
