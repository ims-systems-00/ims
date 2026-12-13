import { useEffect, useRef, useState } from "react";
import { Check, Loader2, X } from "lucide-react";
import { registerOutcomeAddon, useOutcomeQueue } from "@/shared/components/action-outcome";
import { Button } from "@/shared/components/ui/button";
import { useTopIssuesQuery, useVerifyFixMutation } from "../../hooks/use-live-compliance";
import { impactTitle, readinessChanges } from "../../lib/issue-copy";
import { useActionCentreStore, type FixHandoff } from "../../lib/action-centre";
import { LIVE_MODULE_NAMES, type VerifyFixResponse } from "../../types";
import { OutcomeImpactAddon } from "./outcome-impact-addon";
import "./action-centre.css";

/** How long the "Fixed" pill stays when the module popup had already closed. */
const RECENT_MS = 8000;
/** Longest the module popup waits (countdown held) for the readiness check. */
const MAX_CHECK_MS = 8000;

type Recent = { handoff: FixHandoff; result: VerifyFixResponse };

function gainText({ handoff, result }: Recent): string | null {
  const moved = readinessChanges(handoff.issue, handoff.before, result.readiness).find((c) => c.to !== c.from);
  return moved ? `${moved.standard} ${moved.from}% → ${moved.to}%` : null;
}

/**
 * Guided handoff: while the user fixes an issue in its module, a small pill
 * keeps watch and checks the issue after each re-evaluation.
 *
 * One action, one popup. When the module shows its own "what this did"
 * popup, the readiness change goes inside that popup (OutcomeImpactAddon)
 * and the Action Centre opens nothing. Only when the module has no popup
 * does the Action Centre show its impact view.
 */
export function FixHandoffPill({ enabled = true }: { enabled?: boolean }) {
  const handoff = useActionCentreStore((s) => s.handoff);
  const clearHandoff = useActionCentreStore((s) => s.clearHandoff);
  const setMerged = useActionCentreStore((s) => s.setMerged);
  const openAt = useActionCentreStore((s) => s.openAt);
  const outcome = useOutcomeQueue((s) => s.queue[0]);
  const query = useTopIssuesQuery(enabled && Boolean(handoff));
  const verify = useVerifyFixMutation();
  const seen = useRef<Set<string>>(new Set());
  const merging = useRef<number | null>(null);
  const [lastCheck, setLastCheck] = useState<"unchanged" | null>(null);
  const [recent, setRecent] = useState<Recent | null>(null);

  const evaluatedAt = query.data?.evaluatedAt ?? null;

  useEffect(() => registerOutcomeAddon(OutcomeImpactAddon), []);

  function check(into?: number) {
    const current = useActionCentreStore.getState().handoff;
    // A check started by the popup always runs (React Query only reports the
    // latest call, so an earlier stream-triggered check cannot double up).
    if (!current || (into === undefined && verify.isPending)) return;
    verify.mutate(
      { id: current.issue.id, clause: current.issue.clause },
      {
        onSuccess: (result) => {
          // Our own re-check changes the evaluation time: do not loop on it.
          seen.current.add(result.evaluatedAt);
          const showing = useOutcomeQueue.getState().queue[0]?.key;
          const target = into ?? showing;
          if (result.outcome === "unchanged") {
            setLastCheck("unchanged");
            if (into !== undefined) setMerged(null);
            return;
          }
          clearHandoff();
          if (target !== undefined && target === showing) {
            // The module's popup is on screen: the impact goes inside it.
            setMerged({ outcomeKey: target, issue: current.issue, before: current.before, result });
          } else if (into !== undefined) {
            // The module's popup was closed before the check finished: no
            // second popup, just a quiet note the user can open.
            setMerged(null);
            setRecent({ handoff: current, result });
          } else {
            openAt({
              view: {
                name: "impact",
                issue: current.issue,
                done:
                  result.outcome === "resolved"
                    ? `${current.issue.action.label} done in ${LIVE_MODULE_NAMES[current.issue.module]}.`
                    : `${LIVE_MODULE_NAMES[current.issue.module]} updated.`,
                result,
              },
            });
          }
        },
        onError: () => {
          if (into !== undefined) setMerged(null);
        },
      }
    );
  }

  // The module showed its "what this did" popup while we watch: the action
  // that fixes the issue just happened. Check now and report inside it.
  useEffect(() => {
    if (!outcome || !handoff || merging.current === outcome.key) return;
    merging.current = outcome.key;
    setMerged({ outcomeKey: outcome.key, issue: handoff.issue, before: handoff.before, result: null });
    check(outcome.key);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- check reads the latest state
  }, [outcome?.key, handoff]);

  // A new evaluation after the user left (their save triggers one): check.
  useEffect(() => {
    if (!handoff || !evaluatedAt) return;
    if (evaluatedAt === handoff.since || seen.current.has(evaluatedAt)) return;
    seen.current.add(evaluatedAt);
    check();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- check reads the latest handoff
  }, [evaluatedAt, handoff]);

  useEffect(() => {
    seen.current = new Set();
    setLastCheck(null);
    if (handoff?.issue.id) setRecent(null);
  }, [handoff?.issue.id]);

  // Forget the merged impact once its popup has gone.
  useEffect(() => {
    const merged = useActionCentreStore.getState().merged;
    if (merged && merged.outcomeKey !== outcome?.key) setMerged(null);
  }, [outcome?.key, setMerged]);

  // Never hold the module popup's countdown for long if the check is slow.
  const pendingKey = useActionCentreStore((s) => (s.merged && !s.merged.result ? s.merged.outcomeKey : null));
  useEffect(() => {
    if (pendingKey === null) return;
    const timer = window.setTimeout(() => {
      const merged = useActionCentreStore.getState().merged;
      if (merged?.outcomeKey === pendingKey && !merged.result) setMerged(null);
    }, MAX_CHECK_MS);
    return () => window.clearTimeout(timer);
  }, [pendingKey, setMerged]);

  useEffect(() => {
    if (!recent) return;
    const timer = window.setTimeout(() => setRecent(null), RECENT_MS);
    return () => window.clearTimeout(timer);
  }, [recent]);

  if (recent && !handoff) {
    const gain = gainText(recent);
    return (
      <div
        role="status"
        className="acx-pill fixed bottom-4 right-4 z-40 flex max-w-[min(24rem,calc(100vw-2rem))] items-center gap-3 rounded-xl border border-border bg-surface-elevated px-3.5 py-2.5 shadow-lg"
      >
        <span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-full bg-success text-success-foreground">
          <Check className="size-3.5" strokeWidth={3} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[0.6875rem] text-muted-foreground">
            {impactTitle(recent.handoff.issue, recent.result)}
            {gain ? <span className="font-medium text-success"> · {gain}</span> : null}
          </p>
          <p className="truncate text-xs font-medium text-foreground">{recent.handoff.issue.title}</p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-7 shrink-0 rounded-full px-3 text-xs"
          onClick={() => {
            setRecent(null);
            useActionCentreStore.setState({ before: recent.handoff.before });
            openAt({
              view: { name: "impact", issue: recent.handoff.issue, done: recent.handoff.issue.title, result: recent.result },
            });
          }}
        >
          See impact
        </Button>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          className="size-7 shrink-0 text-muted-foreground"
          aria-label="Dismiss"
          onClick={() => setRecent(null)}
        >
          <X className="size-3.5" />
        </Button>
      </div>
    );
  }

  if (!handoff) return null;
  return (
    <div
      role="status"
      className="acx-pill fixed bottom-4 right-4 z-40 flex max-w-[min(24rem,calc(100vw-2rem))] items-center gap-3 rounded-xl border border-border bg-surface-elevated px-3.5 py-2.5 shadow-lg"
    >
      <span aria-hidden className="acx-watch-dot size-2 shrink-0 rounded-full bg-primary" />
      <div className="min-w-0 flex-1">
        <p className="text-[0.6875rem] text-muted-foreground">
          {lastCheck === "unchanged" ? "Not fixed yet. iMS is still watching" : "iMS is watching this fix"}
        </p>
        <p className="truncate text-xs font-medium text-foreground">{handoff.issue.title}</p>
      </div>
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="h-7 shrink-0 rounded-full px-3 text-xs"
        onClick={() => check()}
        disabled={verify.isPending}
      >
        {verify.isPending ? <Loader2 className="size-3 animate-spin" aria-hidden /> : null}
        I've done it
      </Button>
      <Button
        type="button"
        size="icon-sm"
        variant="ghost"
        className="size-7 shrink-0 text-muted-foreground"
        aria-label="Stop watching"
        onClick={clearHandoff}
      >
        <X className="size-3.5" />
      </Button>
    </div>
  );
}
