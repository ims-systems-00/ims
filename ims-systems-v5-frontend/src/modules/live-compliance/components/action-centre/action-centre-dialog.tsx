import { useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/shared/components/ui/dialog";
import {
  useActionCentreQuery,
  useTopIssuesQuery,
  useVerifyFixMutation,
} from "../../hooks/use-live-compliance";
import { useActionCentreStore } from "../../lib/action-centre";
import type { TopIssue } from "../../types";
import { ActionCentreList } from "../action-centre-list";
import { SnoozedList } from "../snoozed-list";
import { FixView } from "./fix-view";
import { ImpactView } from "./impact-view";
import { TopIssuesView } from "./top-issues-view";
import "./action-centre.css";

/**
 * Action Centre v2: the top issues with what is at stake, a guided fix for
 * each inside the dialog, and what the fix did for audit readiness.
 */
export function ActionCentreDialog({ enabled = true }: { enabled?: boolean }) {
  const navigate = useNavigate();
  const open = useActionCentreStore((s) => s.open);
  const setOpen = useActionCentreStore((s) => s.setOpen);
  const greeting = useActionCentreStore((s) => s.greeting);
  const view = useActionCentreStore((s) => s.view);
  const before = useActionCentreStore((s) => s.before);
  const startFix = useActionCentreStore((s) => s.startFix);
  const finishFix = useActionCentreStore((s) => s.finishFix);
  const setImpactResult = useActionCentreStore((s) => s.setImpactResult);
  const showTop = useActionCentreStore((s) => s.showTop);
  const showAll = useActionCentreStore((s) => s.showAll);
  const startHandoff = useActionCentreStore((s) => s.startHandoff);

  const query = useTopIssuesQuery(enabled);
  const data = query.data;
  const all = useActionCentreQuery(data?.scope ?? "mine", enabled && open && view.name === "all");
  const verify = useVerifyFixMutation();
  const verifying = useRef<string | null>(null);

  // Verify a fix made in the dialog (a handoff arrives already verified).
  useEffect(() => {
    if (view.name !== "impact" || view.result || view.error) return;
    const key = `${view.issue.id}|${view.done}`;
    if (verifying.current === key) return;
    verifying.current = key;
    verify.mutate(
      { id: view.issue.id, clause: view.issue.clause },
      {
        onSuccess: (result) => setImpactResult(result),
        onError: () => setImpactResult(null, true),
      }
    );
  }, [view, verify, setImpactResult]);

  function fix(issue: TopIssue) {
    startFix(issue, data?.readiness ?? []);
  }

  function handoff(issue: TopIssue) {
    startHandoff({ issue, before: data?.readiness ?? [], since: data?.evaluatedAt ?? null });
    navigate(issue.action.type === "navigate" ? issue.action.href : "/compliance/live");
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        className="acx-shell sm:max-w-[35rem]"
        // Focus the dialog itself, not the first button: no focus ring on open.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement | null)?.focus();
        }}
      >
        {view.name === "top" ? (
          data ? (
            <TopIssuesView data={data} greeting={greeting} onFix={fix} onShowAll={showAll} />
          ) : (
            <>
              <div className="acx-head">
                <p className="acx-eyebrow">Action centre</p>
                <DialogTitle className="acx-title mt-1">
                  {query.isError ? "Unable to load your actions" : "Finding what needs you…"}
                </DialogTitle>
                <DialogDescription className="mt-1 text-[0.8125rem] text-muted-foreground">
                  {query.isError ? "Try again in a moment." : "iMS is checking your system."}
                </DialogDescription>
              </div>
              {query.isError ? null : (
                <div className="space-y-3 border-t border-border-subtle px-6 py-5" aria-hidden>
                  {[0, 1, 2].map((i) => (
                    <div key={i} className="flex gap-3.5">
                      <span className="size-9 shrink-0 animate-pulse rounded-[0.625rem] bg-muted" />
                      <span className="flex-1 space-y-2 pt-1">
                        <span className="block h-3 w-1/3 animate-pulse rounded bg-muted" />
                        <span className="block h-3.5 w-4/5 animate-pulse rounded bg-muted" />
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </>
          )
        ) : view.name === "fix" ? (
          <FixView
            key={view.issue.id}
            issue={view.issue}
            onBack={showTop}
            onDone={(done) => finishFix(view.issue, done)}
            onHandoff={() => handoff(view.issue)}
          />
        ) : view.name === "impact" ? (
          <ImpactView
            key={`${view.issue.id}|${view.done}`}
            issue={view.issue}
            done={view.done}
            before={before}
            result={view.result}
            error={Boolean(view.error)}
            onBack={showTop}
            onClose={() => setOpen(false)}
          />
        ) : (
          <>
            <div className="acx-head">
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className="-ml-2 size-7 text-muted-foreground"
                  aria-label="Back to top issues"
                  onClick={showTop}
                >
                  <ArrowLeft className="size-4" />
                </Button>
                <p className="acx-eyebrow">Action centre</p>
              </div>
              <DialogTitle className="acx-title mt-1.5">All actions</DialogTitle>
              <DialogDescription className="mt-1 text-[0.8125rem] text-muted-foreground">
                Everything that keeps you audit-ready, by urgency.
              </DialogDescription>
            </div>
            <div className="acx-body acx-view border-t border-border-subtle px-5 py-4">
              {all.data ? (
                <>
                  <ActionCentreList items={all.data.items} onNavigate={() => setOpen(false)} />
                  <SnoozedList />
                </>
              ) : (
                <p className="py-8 text-center text-xs text-muted-foreground">Loading…</p>
              )}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
