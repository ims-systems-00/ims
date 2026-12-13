import { useState } from "react";
import {
  useAssessTenderRequirementMutation,
  useTenderQuestionnaireQuery,
} from "@/modules/tender/hooks/use-tender";
import type { TenderRequirement } from "@/modules/tender/types";
import { Textarea } from "@/shared/components/ui/textarea";
import { cn } from "@/shared/lib/utils";
import { notify } from "@/shared/lib/toast";
import { FixFooter, HandoffLink, Prefilled, Suggestion, type FixerProps } from "./kit";
import { day, param } from "./params";

type Verdict = "comply" | "partial" | "no";
type Answer = { status: Verdict; note: string };

const VERDICTS: Array<{ value: Verdict; label: string }> = [
  { value: "comply", label: "We meet it" },
  { value: "partial", label: "Partly" },
  { value: "no", label: "We can't" },
];

function RequirementRow({
  req,
  answer,
  onChange,
}: {
  req: TenderRequirement;
  answer: Answer;
  onChange: (answer: Answer) => void;
}) {
  const changed = answer.status !== "no";
  return (
    <li className="space-y-2 rounded-lg border border-border-subtle px-3 py-2.5">
      <p className="text-sm text-foreground">
        <span className="mr-1.5 font-medium text-muted-foreground">{req.ref}</span>
        {req.text}
      </p>
      <div role="radiogroup" aria-label={`${req.ref} answer`} className="flex flex-wrap gap-1.5">
        {VERDICTS.map((v) => (
          <button
            key={v.value}
            type="button"
            role="radio"
            aria-checked={answer.status === v.value}
            onClick={() => onChange({ ...answer, status: v.value })}
            className={cn(
              "rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
              answer.status === v.value
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border-subtle hover:bg-muted/50"
            )}
          >
            {v.label}
          </button>
        ))}
      </div>
      {changed ? (
        <Textarea
          aria-label={`How you meet ${req.ref}`}
          rows={2}
          value={answer.note}
          placeholder="How you meet it, and the evidence the buyer can check"
          onChange={(e) => onChange({ ...answer, note: e.target.value })}
        />
      ) : null}
    </li>
  );
}

/**
 * Mandatory bid requirements marked "cannot comply": check each again. Many
 * are met but were assessed before the evidence was in the library.
 */
export function TenderRequirementsFixer({ issue, onDone, onHandoff }: FixerProps) {
  const bidId = param(issue, "bidId");
  const bid = useTenderQuestionnaireQuery(bidId);
  const assess = useAssessTenderRequirementMutation(bidId);
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const [saving, setSaving] = useState(false);
  const gaps = (bid.data?.requirements ?? []).filter((r) => r.level === "mandatory" && r.status === "no");
  const answerOf = (r: TenderRequirement): Answer => answers[r.id] ?? { status: "no", note: r.note ?? "" };
  const changes = gaps.filter((r) => answerOf(r).status !== "no");
  const missingNote = changes.some((r) => answerOf(r).note.trim().length < 5);

  async function submit() {
    setSaving(true);
    let saved = 0;
    try {
      for (const r of changes) {
        const a = answerOf(r);
        await assess.mutateAsync({ rid: r.id, body: { status: a.status, note: a.note.trim() } });
        saved += 1;
      }
      const left = gaps.length - changes.length;
      onDone(
        left
          ? `${saved} of ${gaps.length} requirements updated. ${left} still marked cannot comply.`
          : `All ${gaps.length} mandatory ${gaps.length === 1 ? "requirement is" : "requirements are"} now answered.`
      );
    } catch (error) {
      notify.fromError(error, saved ? `${saved} saved, then one failed` : "Unable to update the requirements");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <Prefilled
        rows={[
          ["Bid", `${param(issue, "buyer")}: ${bid.data?.title ?? param(issue, "title")}`],
          ["Deadline", bid.data?.due ? day(bid.data.due) : issue.due ? day(issue.due) : null],
        ]}
      />
      {bid.isLoading ? (
        <p className="text-xs text-muted-foreground">Loading requirements…</p>
      ) : gaps.length ? (
        <ul className="max-h-80 space-y-2 overflow-y-auto pr-1" aria-label="Requirements marked cannot comply">
          {gaps.map((r) => (
            <RequirementRow
              key={r.id}
              req={r}
              answer={answerOf(r)}
              onChange={(a) => setAnswers((prev) => ({ ...prev, [r.id]: a }))}
            />
          ))}
        </ul>
      ) : (
        <p className="text-xs text-muted-foreground">No requirements are marked cannot comply any more.</p>
      )}
      <Suggestion>
        Check each one again: often the policy, certificate or experience exists but was not in the library when it
        was assessed. If you really cannot meet one, decide whether to bid before you spend more time on it.
      </Suggestion>
      <FixFooter
        busy={saving}
        disabled={!changes.length || missingNote}
        label={changes.length ? `Save ${changes.length} ${changes.length === 1 ? "answer" : "answers"}` : "Save answers"}
        onSubmit={() => void submit()}
        secondary={<HandoffLink onHandoff={onHandoff} label="Open the bid to decide" />}
      />
    </div>
  );
}
