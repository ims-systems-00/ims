import { ArrowLeft } from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { DialogDescription, DialogTitle } from "@/shared/components/ui/dialog";
import { cn } from "@/shared/lib/utils";
import { STAKE_META, dueText } from "../../lib/issue-copy";
import type { TopIssue } from "../../types";
import { fixerFor } from "./fixers";

/** One issue, fixed inside the dialog by its guided fixer. */
export function FixView({
  issue,
  onBack,
  onDone,
  onHandoff,
}: {
  issue: TopIssue;
  onBack: () => void;
  onDone: (done: string) => void;
  onHandoff: () => void;
}) {
  const Fixer = fixerFor(issue.fix.kind);
  const stake = STAKE_META[issue.impact.stake];
  const StakeIcon = stake.icon;
  const due = dueText(issue.due);
  const overdue = Boolean(due?.startsWith("Overdue"));
  return (
    <>
      <div className="acx-head">
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="-ml-2 size-7 text-muted-foreground"
            aria-label="Back to top issues"
            onClick={onBack}
          >
            <ArrowLeft className="size-4" />
          </Button>
          <p className="acx-eyebrow">
            <span className={cn("grid size-4 place-items-center rounded", stake.className)} aria-hidden>
              <StakeIcon className="size-2.5" strokeWidth={2.5} />
            </span>
            {stake.label}
            {issue.clause ? <span className="font-medium normal-case tracking-normal">· Clause {issue.clause}</span> : null}
            {due ? (
              <span className={cn("font-medium normal-case tracking-normal", overdue && "text-destructive")}>· {due}</span>
            ) : null}
          </p>
        </div>
        <DialogTitle className="acx-title mt-1.5 text-[1.0625rem]">{issue.title}</DialogTitle>
        <DialogDescription className="mt-1 text-[0.8125rem] leading-relaxed text-muted-foreground">
          {issue.impact.headline}
        </DialogDescription>
      </div>
      <div className="acx-body acx-fix-body acx-view border-t border-border-subtle px-6 pt-4">
        <Fixer issue={issue} onDone={onDone} onHandoff={onHandoff} />
      </div>
    </>
  );
}
