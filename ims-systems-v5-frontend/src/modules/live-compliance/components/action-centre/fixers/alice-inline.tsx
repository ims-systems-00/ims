import { useEffect, useRef, useState } from "react";
import { Check, Loader2, RotateCcw, Sparkles } from "lucide-react";
import { AliceMarkdown } from "@/modules/ai";
import { Button } from "@/shared/components/ui/button";
import { notify } from "@/shared/lib/toast";
import { runAliceTask } from "../../../api/alice";
import { useApproveAliceDraftMutation, useDiscardAliceDraftMutation } from "../../../hooks/use-alice";
import type { AliceDraft, AliceTaskId } from "../../../types";
import { FixFooter, type FixerProps, HandoffLink } from "./kit";
import { param } from "./params";

type State =
  | { name: "idle" }
  | { name: "running"; steps: string[] }
  | { name: "draft"; draft: AliceDraft };

/**
 * ALICE drafts the fix inside the Action Centre: status lines while she
 * works, then the draft to review. Approving applies it through the owning
 * module (and its permission checks), exactly like the ALICE sheet.
 */
export function AliceInlineDraft({
  task,
  refId,
  intro,
  autoStart = false,
  onApproved,
  footerSecondary,
}: {
  task: AliceTaskId;
  refId: string | null;
  /** Button text before ALICE starts ("Draft new controls with ALICE"). */
  intro: string;
  autoStart?: boolean;
  /** The draft was applied; `message` says what it did. */
  onApproved: (message: string) => void;
  footerSecondary?: React.ReactNode;
}) {
  const [state, setState] = useState<State>({ name: "idle" });
  const approve = useApproveAliceDraftMutation();
  const discard = useDiscardAliceDraftMutation();
  const abort = useRef<AbortController | null>(null);
  const started = useRef(false);

  async function run() {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setState({ name: "running", steps: [] });
    try {
      const draft = await runAliceTask({
        task,
        ref: refId,
        signal: controller.signal,
        onStatus: (message) =>
          setState((s) => (s.name === "running" ? { name: "running", steps: [...s.steps, message] } : s)),
      });
      setState({ name: "draft", draft });
    } catch (error) {
      if (controller.signal.aborted) return;
      notify.fromError(error, "ALICE could not draft this. Try again, or do it in the module.");
      setState({ name: "idle" });
    }
  }

  useEffect(() => {
    if (autoStart && !started.current) {
      started.current = true;
      void run();
    }
    return () => abort.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- start once
  }, []);

  if (state.name === "idle") {
    return (
      <Button type="button" variant="outline" className="w-full justify-center gap-2" onClick={() => void run()}>
        <Sparkles className="size-4 text-primary" aria-hidden />
        {intro}
      </Button>
    );
  }

  if (state.name === "running") {
    return (
      <div className="space-y-1.5 rounded-lg border border-primary/25 bg-primary/5 px-3 py-2.5" role="status">
        <p className="flex items-center gap-2 text-xs font-medium text-primary">
          <Loader2 className="size-3.5 animate-spin" aria-hidden />
          ALICE is drafting this from your records…
        </p>
        <ul className="space-y-0.5">
          {state.steps.map((step, i) => (
            <li key={`${i}-${step}`} className="flex items-center gap-1.5 text-[0.6875rem] text-muted-foreground">
              <Check className="size-3 text-success" aria-hidden />
              {step}
            </li>
          ))}
        </ul>
      </div>
    );
  }

  const { draft } = state;
  const canApply = draft.status === "pending" && Boolean(draft.applyLabel);
  return (
    <div className="space-y-3">
      <div className="max-h-64 overflow-y-auto rounded-lg border border-border-subtle bg-muted/20 px-3 py-2.5 text-sm">
        <p className="mb-1 flex items-center gap-1.5 text-[0.6875rem] font-medium text-primary">
          <Sparkles className="size-3" aria-hidden />
          Drafted by ALICE. Check it before you approve.
        </p>
        <AliceMarkdown>{draft.markdown}</AliceMarkdown>
      </div>
      {canApply ? (
        <FixFooter
          busy={approve.isPending}
          label={draft.applyLabel!}
          onSubmit={() =>
            approve.mutate(draft.id, {
              onSuccess: (result) => onApproved(result.appliedMessage ?? draft.applyLabel!),
              onError: (error) => notify.fromError(error, "Unable to apply ALICE's draft"),
            })
          }
          secondary={
            <div className="flex items-center gap-1">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="text-xs"
                disabled={approve.isPending || discard.isPending}
                onClick={() => {
                  discard.mutate(draft.id);
                  void run();
                }}
              >
                <RotateCcw className="size-3.5" aria-hidden />
                Try again
              </Button>
              {footerSecondary}
            </div>
          }
        />
      ) : (
        <div className="acx-fix-foot flex flex-wrap items-center justify-between gap-2">
          {footerSecondary}
          <Button type="button" variant="ghost" size="sm" className="text-xs" onClick={() => void run()}>
            <RotateCcw className="size-3.5" aria-hidden />
            Try again
          </Button>
        </div>
      )}
    </div>
  );
}

/** Generic fix: ALICE drafts it, the user approves (role competencies, hazards, root cause, review pack). */
export function AliceApproveFixer({ issue, onDone, onHandoff }: FixerProps) {
  const task = param(issue, "task") as AliceTaskId;
  const ref = param(issue, "ref") || null;
  const subject = param(issue, "subject");
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">{issue.why}</p>
      <AliceInlineDraft
        task={task}
        refId={ref}
        intro={issue.offer?.label ?? `Draft it with ALICE${subject ? ` for ${subject}` : ""}`}
        autoStart
        onApproved={onDone}
        footerSecondary={<HandoffLink onHandoff={onHandoff} label="Do it myself" />}
      />
    </div>
  );
}
