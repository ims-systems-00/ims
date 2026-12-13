import { useEffect, useRef } from "react";
import { ArrowLeft, Loader2, ShieldCheck } from "lucide-react";
import { useCelebrate } from "@/shared/celebrate";
import { Button } from "@/shared/components/ui/button";
import { DialogDescription, DialogTitle } from "@/shared/components/ui/dialog";
import {
  changedFirst,
  clauseChanges,
  impactMeaning,
  impactTitle,
  impactTone,
  isCompliant,
  readinessChanges,
} from "../../lib/issue-copy";
import type { ReadinessRow, TopIssue, VerifyFixResponse } from "../../types";
import { ClauseChangeLine, ReadinessGain } from "./readiness";

/** Readiness, clause health and what it means: shared with the merged module popup. */
export function ImpactDetails({
  issue,
  before,
  result,
}: {
  issue: TopIssue;
  before: ReadinessRow[] | null;
  result: VerifyFixResponse;
}) {
  const clauses = clauseChanges(issue.clauses, result.clauses);
  const readiness = changedFirst(readinessChanges(issue, before, result.readiness));
  return (
    <div className="space-y-4 text-left">
      {readiness.length ? (
        <section className="space-y-2.5">
          <h3 className="acx-section">Audit readiness</h3>
          <ul className="space-y-3.5" aria-label="Audit readiness">
            {readiness.map((change) => (
              <ReadinessGain key={change.standard} change={change} />
            ))}
          </ul>
        </section>
      ) : null}
      {clauses.length ? (
        <section className="space-y-2">
          <h3 className="acx-section">Clause health</h3>
          <ul className="space-y-1.5" aria-label="Clause health">
            {clauses.map((c) => (
              <ClauseChangeLine key={`${c.standard}-${c.clause}`} change={c} />
            ))}
          </ul>
        </section>
      ) : null}
      <p className="flex gap-2 rounded-lg bg-muted/50 px-3 py-2.5 text-[0.8125rem] leading-relaxed text-foreground">
        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
        <span>{impactMeaning(issue, result, clauses)}</span>
      </p>
    </div>
  );
}

/**
 * After a guided fix: what really changed, verified on the server. Readiness
 * animates from what the user saw before to what it is now.
 */
export function ImpactView({
  issue,
  done,
  before,
  result,
  error,
  onBack,
  onClose,
}: {
  issue: TopIssue;
  done: string;
  before: ReadinessRow[] | null;
  result: VerifyFixResponse | null;
  error: boolean;
  onBack: () => void;
  onClose: () => void;
}) {
  const celebrate = useCelebrate();
  const seal = useRef<HTMLDivElement>(null);
  const played = useRef(false);
  const gained = result
    ? clauseChanges(issue.clauses, result.clauses).some((c) => !isCompliant(c.from) && isCompliant(c.to))
    : false;

  useEffect(() => {
    if (!result || played.current) return;
    played.current = true;
    if (gained) celebrate.confetti();
    celebrate.medium(seal.current, { points: true, silent: !gained });
  }, [result, gained, celebrate]);

  const checking = !result && !error;
  const title = checking ? "Saved" : result ? impactTitle(issue, result) : done;

  return (
    <>
      <div className="acx-hero" data-tone={checking ? "neutral" : impactTone(result)} role="status">
        {checking ? (
          <div className="mb-2.5 grid size-16 place-items-center rounded-full bg-muted">
            <Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden />
          </div>
        ) : (
          <div ref={seal} className="acx-seal">
            <svg viewBox="0 0 48 48" className="size-9" aria-hidden>
              <path d="M12 25l8 8 16-18" />
            </svg>
          </div>
        )}
        <DialogTitle className="acx-title text-xl">{title}</DialogTitle>
        <DialogDescription className="text-sm text-muted-foreground">
          {checking ? `${done} Checking what it changed for your audit readiness…` : done}
        </DialogDescription>
      </div>

      {checking ? null : (
        <div className="acx-body acx-rise px-6 pb-5 pt-1" style={{ animationDelay: "0.3s" }}>
          {result ? (
            <ImpactDetails issue={issue} before={before} result={result} />
          ) : (
            <p className="text-center text-xs text-muted-foreground">
              Saved. iMS could not re-check readiness just now; it updates within a minute.
            </p>
          )}
        </div>
      )}

      <div className="acx-foot">
        <Button type="button" variant="ghost" size="sm" className="-ml-2 gap-1.5" onClick={onBack}>
          <ArrowLeft className="size-3.5" aria-hidden />
          Back to my top issues
        </Button>
        <Button type="button" className="ml-auto" onClick={onClose} autoFocus>
          Done
        </Button>
      </div>
    </>
  );
}
