import type { CSSProperties } from "react";
import { AlertTriangle, ArrowRight, Check, TrendingUp } from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { DialogDescription, DialogTitle } from "@/shared/components/ui/dialog";
import { cn } from "@/shared/lib/utils";
import { STAKE_META, dueText, readinessHint } from "../../lib/issue-copy";
import { SEVERITY_LABELS } from "../../lib/health";
import type { TopIssue, TopIssuesResponse } from "../../types";
import { SnoozeButton } from "../snooze-button";
import { isGuided } from "./fixers";

function greetingText(date = new Date()): string {
  const hour = date.getHours();
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

function topTitle(count: number): string {
  if (!count) return "You're all caught up";
  return count === 1
    ? "1 thing stands between you and a clean audit"
    : `${count} things stand between you and a clean audit`;
}

function Sep() {
  return (
    <span aria-hidden className="text-muted-foreground/50">
      ·
    </span>
  );
}

function IssueRow({
  issue,
  index,
  onFix,
}: {
  issue: TopIssue;
  index: number;
  onFix: (issue: TopIssue) => void;
}) {
  const stake = STAKE_META[issue.impact.stake];
  const StakeIcon = stake.icon;
  const due = dueText(issue.due);
  const hint = readinessHint(issue.impact.readiness);
  const overdue = Boolean(due?.startsWith("Overdue"));

  return (
    <li aria-label={issue.title} className="acx-issue" style={{ "--acx-i": index } as CSSProperties}>
      <span className={cn("acx-tile", stake.className)} aria-hidden>
        <StakeIcon className="size-[1.125rem]" strokeWidth={2} />
      </span>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[0.6875rem] leading-5">
          <span className="sr-only">{SEVERITY_LABELS[issue.severity]} priority. </span>
          <span className="font-semibold uppercase tracking-[0.06em] text-muted-foreground">{stake.label}</span>
          {due ? (
            <>
              <Sep />
              <span className={overdue ? "font-medium text-destructive" : "text-muted-foreground"}>{due}</span>
            </>
          ) : null}
          {issue.clause ? (
            <>
              <Sep />
              <span className="text-muted-foreground">Clause {issue.clause}</span>
            </>
          ) : null}
          {hint ? (
            <span className="ml-auto inline-flex items-center gap-1 font-medium text-success">
              <TrendingUp className="size-3" aria-hidden />
              {hint}
            </span>
          ) : null}
        </div>

        <p className="mt-0.5 text-[0.9375rem] font-semibold leading-snug tracking-[-0.006em] text-foreground">
          {issue.title}
        </p>
        <p className="mt-1 text-[0.8125rem] leading-relaxed text-muted-foreground">{issue.impact.headline}</p>
        {issue.impact.ifIgnored ? (
          <p className="acx-ignored mt-2.5">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" aria-hidden />
            <span>
              <span className="font-semibold">If ignored: </span>
              {issue.impact.ifIgnored}
            </span>
          </p>
        ) : null}

        <div className="mt-3 flex items-center gap-1">
          <Button
            type="button"
            size="sm"
            variant={index === 0 ? "default" : "outline"}
            className="h-8 gap-1.5 px-3.5"
            onClick={() => onFix(issue)}
          >
            {isGuided(issue.fix.kind) ? "Fix it now" : issue.action.label}
            <ArrowRight className="size-3.5" aria-hidden />
          </Button>
          <SnoozeButton adviceId={issue.id} title={issue.title} className="size-8 text-muted-foreground" />
          {issue.similar ? (
            <span className="ml-auto text-[0.6875rem] text-muted-foreground">+{issue.similar} more like this</span>
          ) : null}
        </div>
      </div>
    </li>
  );
}

/**
 * The few issues that matter most: what is at stake, what happens if it is
 * left, and a fix. Renders the dialog's header, body and footer.
 */
export function TopIssuesView({
  data,
  greeting,
  onFix,
  onShowAll,
}: {
  data: TopIssuesResponse;
  greeting: boolean;
  onFix: (issue: TopIssue) => void;
  onShowAll: () => void;
}) {
  const count = data.top.length;
  const more = data.counts.total - count;

  return (
    <>
      <div className="acx-head">
        <p className="acx-eyebrow">{greeting ? greetingText() : "Action centre"}</p>
        <DialogTitle className="acx-title mt-1">{topTitle(count)}</DialogTitle>
        <DialogDescription className="mt-1 text-[0.8125rem] leading-relaxed text-muted-foreground">
          {count
            ? "Ranked by what they put at stake. Fix each one right here."
            : "iMS checks your system continuously and brings anything new here first."}
        </DialogDescription>
      </div>

      <div className="acx-body border-t border-border-subtle">
        {count ? (
          <ol aria-label="Top issues">
            {data.top.map((issue, i) => (
              <IssueRow key={issue.id} issue={issue} index={i} onFix={onFix} />
            ))}
          </ol>
        ) : (
          <div className="acx-view flex flex-col items-center gap-3 px-6 py-10 text-center">
            <span className="grid size-11 place-items-center rounded-full bg-success/12 text-success">
              <Check className="size-5" strokeWidth={2.5} aria-hidden />
            </span>
            <div>
              <p className="text-sm font-semibold text-foreground">Nothing needs you right now</p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                iMS keeps checking and tells you before anything lapses.
              </p>
            </div>
          </div>
        )}
      </div>

      {more > 0 ? (
        <div className="acx-foot">
          <p className="text-xs text-muted-foreground">
            {more} more {more === 1 ? "action" : "actions"} after these
          </p>
          <Button type="button" variant="ghost" size="sm" className="ml-auto gap-1.5" onClick={onShowAll}>
            See all {data.counts.total} actions
            <ArrowRight className="size-3.5" aria-hidden />
          </Button>
        </div>
      ) : null}
    </>
  );
}
