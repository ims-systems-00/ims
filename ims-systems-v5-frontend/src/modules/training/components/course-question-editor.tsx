import { Lock, Plus, Sparkles, Trash2, X } from "lucide-react";
import { FormField } from "@/shared/components/form-field";
import { Button } from "@/shared/components/ui/button";
import { cn } from "@/shared/lib/utils";
import type { TrainingCourseQuestion } from "../types";

const MAX_OPTIONS = 8;

type CourseQuestionEditorProps = {
  question: TrainingCourseQuestion;
  index: number;
  disabled?: boolean;
  /** Drafted by ALICE and not yet checked: marked for the person to review. */
  aliceDraft?: boolean;
  onChange: (patch: Partial<TrainingCourseQuestion>) => void;
  onRemove: () => void;
};

export function CourseQuestionEditor({
  question: q,
  index,
  disabled,
  aliceDraft,
  onChange,
  onRemove,
}: CourseQuestionEditorProps) {
  const off = disabled || q.locked;
  const name = `correct-${q.id}`;

  function setOption(i: number, value: string) {
    onChange({ opts: q.opts.map((o, j) => (j === i ? value : o)) });
  }

  function removeOption(i: number) {
    const opts = q.opts.filter((_, j) => j !== i);
    const a = q.a === i ? -1 : q.a > i ? q.a - 1 : q.a;
    onChange({ opts, a });
  }

  return (
    <div className={cn("space-y-3 p-4", aliceDraft && "bg-primary/[0.03]")}>
      {aliceDraft ? (
        <div className="flex items-center gap-1.5 pl-8 text-xs font-medium text-primary">
          <Sparkles className="size-3.5" />
          Drafted by ALICE: check the question, the options and the correct answer
        </div>
      ) : null}
      <div className="flex items-start gap-3">
        <span className="ims-text-meta w-5 shrink-0 pt-2 text-right tabular-nums">{index + 1}</span>
        <FormField label="Question" className="flex-1">
          <textarea
            className="ims-field min-h-[60px]"
            value={q.q}
            disabled={off}
            maxLength={1000}
            onChange={(e) => onChange({ q: e.target.value })}
          />
        </FormField>
        <div className="shrink-0 pt-6">
          {q.locked ? (
            <span
              className="flex size-8 items-center justify-center text-muted-foreground"
              title="iMS standard question: it can't be changed or removed"
            >
              <Lock className="size-3.5" />
            </span>
          ) : (
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label="Remove question"
              disabled={disabled}
              onClick={onRemove}
            >
              <Trash2 className="size-3.5" />
            </Button>
          )}
        </div>
      </div>

      <fieldset className="space-y-2 pl-8" disabled={off}>
        <legend className="mb-1 text-xs text-muted-foreground">
          Options. Choose the correct answer.
        </legend>
        {q.opts.map((opt, i) => (
          <div
            key={i}
            className={cn(
              "flex items-center gap-2 rounded-lg border px-2 py-1",
              q.a === i ? "border-success/50 bg-success/5" : "border-transparent"
            )}
          >
            <input
              type="radio"
              name={name}
              aria-label={`Option ${i + 1} is correct`}
              checked={q.a === i}
              onChange={() => onChange({ a: i })}
            />
            <input
              className="ims-field ims-field-sm flex-1"
              value={opt}
              maxLength={300}
              aria-label={`Option ${i + 1}`}
              onChange={(e) => setOption(i, e.target.value)}
            />
            {q.opts.length > 2 && !off ? (
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label={`Remove option ${i + 1}`}
                onClick={() => removeOption(i)}
              >
                <X className="size-3.5" />
              </Button>
            ) : null}
          </div>
        ))}
        {!off && q.opts.length < MAX_OPTIONS ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => onChange({ opts: [...q.opts, ""] })}
          >
            <Plus className="size-3.5" /> Add option
          </Button>
        ) : null}
      </fieldset>

      <div className="pl-8">
        <FormField label="Why (shown once the answer may be revealed)">
          <input
            className="ims-field"
            value={q.why}
            disabled={off}
            maxLength={2000}
            onChange={(e) => onChange({ why: e.target.value })}
          />
        </FormField>
      </div>
    </div>
  );
}
