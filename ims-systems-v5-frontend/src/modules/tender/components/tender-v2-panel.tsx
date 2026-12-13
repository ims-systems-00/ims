import { useState } from "react";
import { askConfirm } from "@/shared/components/confirm-store";
import { Link } from "react-router-dom";
import { CheckCircle2, ListTodo, Loader2, ShieldCheck, Sparkles } from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { QueryErrorState } from "@/shared/components/query-error-state";
import { useSheetAction } from "@/shared/hooks/use-sheet-action";
import { notify } from "@/shared/lib/toast";
import {
  useMakeTenderGapTaskMutation,
  useSignOffTenderMutation,
  useTenderAliceBidMutation,
  useTenderGapsQuery,
  useWithdrawTenderSignOffMutation,
} from "../hooks/use-tender";
import type {
  TenderBidDecision,
  TenderBidReview,
  TenderBidSummary,
  TenderQuestionnaire,
} from "../types";

function formatWhen(value: string): string {
  return new Date(value).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

const VERDICT_LABEL: Record<TenderBidDecision["verdict"], string> = {
  bid: "Bid",
  review: "Check first",
  "no-bid": "Not ready to bid",
};

/** Said when ALICE was slow or unavailable and the rules answered instead. */
function EngineNote({ engine }: { engine: "alice" | "rules" }) {
  return (
    <p className="text-xs text-muted-foreground">
      {engine === "alice" ? "Written by ALICE from this bid's records." : "ALICE was unavailable, so this is the rules' own check."}
    </p>
  );
}

/**
 * Tender v2 (N4, release 4 Dec 2026), shown only when the organisation has
 * the tender_v2 flag: director sign-off recorded by the server, gaps as
 * owned tasks, ALICE on the whole bid, and the hash of every file handed out.
 */
export function TenderV2Panel({ Q, canEdit }: { Q: TenderQuestionnaire; canEdit: boolean }) {
  const qid = Q.id;
  const action = useSheetAction();
  const signOff = useSignOffTenderMutation(qid);
  const withdraw = useWithdrawTenderSignOffMutation(qid);
  const gapsQuery = useTenderGapsQuery(qid, true);
  const makeTask = useMakeTenderGapTaskMutation(qid);
  const decision = useTenderAliceBidMutation(qid, "decision");
  const review = useTenderAliceBidMutation(qid, "review");
  const summary = useTenderAliceBidMutation(qid, "summary");
  const [taskFor, setTaskFor] = useState<string | null>(null);
  const submitted = Q.status === "submitted";
  const hashed = (Q.exports ?? []).filter((e) => e.sha256);

  return (
    <div className="space-y-4" data-testid="tender-v2-panel">
      <section className="rounded-xl border border-border-subtle p-4 space-y-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <ShieldCheck className="size-4" aria-hidden />
          Director sign-off
        </h3>
        {Q.signoff ? (
          <>
            <p className="text-sm">
              Signed off by <span className="font-medium">{Q.signoff.name}</span> on {formatWhen(Q.signoff.at)}.
              Answers are locked.
            </p>
            {Q.signoff.note ? <p className="text-sm text-muted-foreground">“{Q.signoff.note}”</p> : null}
            {canEdit && !submitted ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={withdraw.isPending}
                onClick={async () => {
                  if (
                    !(await askConfirm({
                      title: "Withdraw the sign-off?",
                      description: "Answers unlock and the bid can't be exported until it is signed off again.",
                      confirmLabel: "Withdraw sign-off",
                    }))
                  )
                    return;
                  try {
                    await withdraw.mutateAsync();
                    notify.success("Sign-off withdrawn. Answers can be changed again");
                  } catch (error) {
                    notify.fromError(error, "Unable to withdraw the sign-off");
                  }
                }}
              >
                Withdraw sign-off
              </Button>
            ) : null}
          </>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">
              A director signs the bid off before it can be exported or sent. Your name and the time are recorded.
            </p>
            {canEdit && !submitted ? (
              <Button
                type="button"
                size="sm"
                disabled={action.pending}
                onClick={() =>
                  void action.run("tender.signoff", {
                    save: () => signOff.mutateAsync({}),
                    record: { title: `${Q.buyer}: ${Q.title}` },
                    errorMessage: "Unable to sign off",
                  })
                }
              >
                {action.pending ? <Loader2 className="size-4 animate-spin" /> : <CheckCircle2 className="size-4" />}
                Sign off
              </Button>
            ) : null}
          </>
        )}
      </section>

      <section className="rounded-xl border border-border-subtle p-4 space-y-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <ListTodo className="size-4" aria-hidden />
          Gaps
        </h3>
        {gapsQuery.isError ? (
          <QueryErrorState what="the gaps" error={gapsQuery.error} onRetry={() => void gapsQuery.refetch()} compact />
        ) : gapsQuery.isLoading ? (
          <p className="text-sm text-muted-foreground">Checking the bid…</p>
        ) : !gapsQuery.data?.items.length ? (
          <p className="text-sm text-muted-foreground">No gaps: every requirement and answer is in place.</p>
        ) : (
          <ul className="space-y-2">
            {gapsQuery.data.items.map((gap) => (
              <li key={gap.key} className="flex flex-wrap items-start justify-between gap-2 text-sm">
                <span className={gap.severity === "blocker" ? "text-destructive" : "text-amber-700 dark:text-amber-400"}>
                  {gap.text}
                </span>
                {gap.taskId ? (
                  <Link className="text-xs font-medium text-info hover:underline" to={`/tasks?task=${encodeURIComponent(gap.taskId)}`}>
                    Task created
                  </Link>
                ) : canEdit && !submitted ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={makeTask.isPending}
                    onClick={async () => {
                      setTaskFor(gap.key);
                      try {
                        await makeTask.mutateAsync({ key: gap.key });
                        notify.success("Task created and assigned to you");
                      } catch (error) {
                        notify.fromError(error, "Unable to create the task");
                      } finally {
                        setTaskFor(null);
                      }
                    }}
                  >
                    {taskFor === gap.key ? <Loader2 className="size-4 animate-spin" /> : null}
                    Make a task
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-xl border border-border-subtle p-4 space-y-3">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <Sparkles className="size-4" aria-hidden />
          ALICE on this bid
        </h3>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" disabled={decision.isPending} onClick={() => decision.mutate()}>
            {decision.isPending ? <Loader2 className="size-4 animate-spin" /> : null}
            Explain bid / no-bid
          </Button>
          <Button type="button" variant="outline" size="sm" disabled={review.isPending} onClick={() => review.mutate()}>
            {review.isPending ? <Loader2 className="size-4 animate-spin" /> : null}
            Check before sign-off
          </Button>
          <Button type="button" variant="outline" size="sm" disabled={summary.isPending} onClick={() => summary.mutate()}>
            {summary.isPending ? <Loader2 className="size-4 animate-spin" /> : null}
            Draft cover letter
          </Button>
        </div>
        {decision.isError ? <QueryErrorState what="the bid decision" error={decision.error} compact /> : null}
        {decision.data ? <DecisionView value={decision.data} /> : null}
        {review.isError ? <QueryErrorState what="the check" error={review.error} compact /> : null}
        {review.data ? <ReviewView value={review.data} /> : null}
        {summary.isError ? <QueryErrorState what="the cover letter" error={summary.error} compact /> : null}
        {summary.data ? <SummaryView value={summary.data} /> : null}
      </section>

      {hashed.length ? (
        <section className="rounded-xl border border-border-subtle p-4 space-y-2">
          <h3 className="text-sm font-semibold">Files handed out</h3>
          <p className="text-xs text-muted-foreground">
            Each file's fingerprint (SHA-256) is kept, so you can prove later exactly what was sent.
          </p>
          <ul className="space-y-1 text-xs">
            {hashed.map((e) => (
              <li key={`${e.t}-${e.sha256}`} className="flex flex-wrap gap-x-2">
                <span className="font-medium">{e.name ?? e.format}</span>
                <span className="text-muted-foreground">
                  {formatWhen(e.t)} by {e.by}
                </span>
                <code className="break-all text-muted-foreground" title={e.sha256}>
                  {e.sha256!.slice(0, 16)}…
                </code>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function DecisionView({ value }: { value: TenderBidDecision }) {
  return (
    <div className="space-y-1 rounded-lg bg-muted/40 p-3 text-sm" data-testid="tender-decision">
      <p>
        <span className="font-semibold">{VERDICT_LABEL[value.verdict]}:</span> {value.headline}
      </p>
      {value.reasons.length ? (
        <ul className="list-disc space-y-0.5 pl-5">
          {value.reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      ) : null}
      <EngineNote engine={value.engine} />
    </div>
  );
}

function ReviewView({ value }: { value: TenderBidReview }) {
  return (
    <div className="space-y-1 rounded-lg bg-muted/40 p-3 text-sm">
      <p className="font-semibold">{value.ok ? "Ready for sign-off" : "Fix these before sign-off"}</p>
      {value.issues.length ? (
        <ul className="list-disc space-y-0.5 pl-5">
          {value.issues.map((i) => (
            <li key={i.text} className={i.sev === "bad" ? "text-destructive" : undefined}>
              {i.text}
            </li>
          ))}
        </ul>
      ) : null}
      {value.suggestions.length ? (
        <ul className="list-disc space-y-0.5 pl-5 text-muted-foreground">
          {value.suggestions.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ul>
      ) : null}
      <EngineNote engine={value.engine} />
    </div>
  );
}

function SummaryView({ value }: { value: TenderBidSummary }) {
  return (
    <div className="space-y-2 rounded-lg bg-muted/40 p-3 text-sm">
      <p className="font-semibold">Executive summary</p>
      <p className="whitespace-pre-wrap">{value.executiveSummary}</p>
      <p className="font-semibold">Cover letter</p>
      <p className="whitespace-pre-wrap">{value.coverLetter}</p>
      {value.winThemes.length ? <p>Win themes: {value.winThemes.join(", ")}</p> : null}
      <EngineNote engine={value.engine} />
    </div>
  );
}
