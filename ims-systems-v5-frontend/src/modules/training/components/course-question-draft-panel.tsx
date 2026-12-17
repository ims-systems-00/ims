import { useState } from "react";
import { Loader2, Sparkles, X } from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { notify } from "@/shared/lib/toast";
import { useDraftCourseQuestionsMutation } from "../hooks/use-training";
import { plural } from "../lib/course-editor";
import type { DraftQuestionsResult, TrainingCourseModule } from "../types";

type CourseQuestionDraftPanelProps = {
  cid: string;
  modules: TrainingCourseModule[];
  disabled?: boolean;
  /** Save unsaved edits first, so ALICE reads what the editor shows. False stops the draft. */
  beforeDraft: () => Promise<boolean>;
  onDrafted: (questions: DraftQuestionsResult["questions"]) => void;
};

const COUNTS = [3, 5, 8, 10] as const;

/** Something ALICE can read: teaching text, checklist points or an uploaded file. */
export function readableModule(m: TrainingCourseModule): boolean {
  return Boolean(m.body?.trim() || m.items?.some((x) => x.trim()) || m.fileId);
}

/**
 * ALICE drafts questions from the course's own modules. They are added to the
 * editor unsaved and marked, for a person to check before saving.
 */
export function CourseQuestionDraftPanel({
  cid,
  modules,
  disabled,
  beforeDraft,
  onDrafted,
}: CourseQuestionDraftPanelProps) {
  const draft = useDraftCourseQuestionsMutation(cid);
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const [count, setCount] = useState<number>(5);
  const [last, setLast] = useState<DraftQuestionsResult | null>(null);

  const readable = modules.filter(readableModule);
  const chosen = picked ?? new Set(readable.map((m) => m.id));
  const busy = disabled || draft.isPending;

  function toggle(id: string) {
    const next = new Set(chosen);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setPicked(next);
  }

  async function run() {
    if (!chosen.size) return;
    if (!(await beforeDraft())) return;
    try {
      const res = await draft.mutateAsync({ moduleIds: [...chosen], count });
      setLast(res);
      if (res.questions.length) {
        onDrafted(res.questions);
        notify.success(`${plural(res.questions.length, "question")} drafted. Check each one, then save`);
      } else {
        notify.info("ALICE could not draft questions from this material. Add more teaching text, or write them yourself");
      }
    } catch (error) {
      notify.fromError(error, "ALICE could not draft questions");
    }
  }

  if (!open) {
    return (
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={disabled || readable.length === 0}
        title={readable.length ? undefined : "Add teaching text or upload a document to a module first"}
        onClick={() => setOpen(true)}
      >
        <Sparkles className="size-3.5" /> Draft questions with ALICE
      </Button>
    );
  }

  return (
    <div className="space-y-3 rounded-xl border border-border-subtle bg-muted/30 p-4">
      <div className="flex items-start gap-3">
        <Sparkles className="mt-0.5 size-4 shrink-0 text-primary" />
        <div className="min-w-0 flex-1">
          <div className="text-sm font-medium">Draft questions with ALICE</div>
          <p className="ims-text-meta">
            ALICE writes questions from these modules only, and adds them below unsaved. Check every question and
            answer before you save: you are responsible for what learners are tested on.
          </p>
        </div>
        <Button type="button" size="icon-sm" variant="ghost" aria-label="Close" disabled={draft.isPending} onClick={() => setOpen(false)}>
          <X className="size-3.5" />
        </Button>
      </div>

      <div className="space-y-1.5 pl-7">
        <div className="ims-text-label">Read from</div>
        {modules.map((m) => {
          const ok = readableModule(m);
          return (
            <label
              key={m.id}
              className={ok ? "flex cursor-pointer items-center gap-2 text-sm" : "flex items-center gap-2 text-sm text-muted-foreground"}
            >
              <input type="checkbox" checked={ok && chosen.has(m.id)} disabled={!ok || busy} onChange={() => toggle(m.id)} />
              <span className="truncate">{m.title || "Untitled module"}</span>
              {!ok ? <span className="ims-text-meta">no text or file to read</span> : m.fileId ? <span className="ims-text-meta">· {m.fileName || "file"}</span> : null}
            </label>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2 pl-7">
        <label className="flex items-center gap-2 text-sm">
          Questions
          <select className="ims-field w-20" value={count} disabled={busy} onChange={(e) => setCount(Number(e.target.value))}>
            {COUNTS.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <Button type="button" size="sm" disabled={busy || chosen.size === 0} onClick={() => void run()}>
          {draft.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}
          {draft.isPending ? "Drafting…" : "Draft"}
        </Button>
      </div>

      {last && (last.skipped.length || last.truncated) ? (
        <ul className="ims-text-meta list-disc space-y-0.5 pl-11">
          {last.skipped.map((s) => (
            <li key={s.module}>
              {s.module}: {s.reason}
            </li>
          ))}
          {last.truncated ? <li>The material is long: ALICE read the first part only. Choose fewer modules to cover the rest.</li> : null}
        </ul>
      ) : null}
    </div>
  );
}
