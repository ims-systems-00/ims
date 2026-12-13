import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Loader2, Sparkles, Upload } from "lucide-react";
import {
  useDraftTenderQuestionnaireMutation,
  useSetTenderAnswerMutation,
  useTenderQuestionnaireQuery,
  useTenderQuestionnairesQuery,
} from "@/modules/tender/hooks/use-tender";
import { TenderImportDialog } from "@/modules/tender/components/tender-import-dialog";
import type { TenderQuestion, TenderQuestionnaire } from "@/modules/tender/types";
import { EmptyState } from "@/shared/components/empty-state";
import { PageLoader } from "@/shared/components/ims-loader";
import { StatusBadge } from "@/shared/components/status-badge";
import { Button } from "@/shared/components/ui/button";
import { notify } from "@/shared/lib/toast";
import { cn } from "@/shared/lib/utils";
import { formatDay, plural } from "../lib/format";
import { needsYou, progress } from "../lib/questionnaire";
import { SendDialog } from "./send-dialog";

function Source({ q }: { q: TenderQuestion }) {
  const sources = (q.sources ?? []).slice(0, 4);
  if (!q.answer || !sources.length) return null;
  return (
    <p className="text-xs text-muted-foreground">
      Source:{" "}
      {sources.map((s, i) => (
        <span key={`${s.kind}-${s.id}`}>
          {i ? " · " : ""}
          {s.href?.startsWith("/") ? (
            <Link to={s.href} className="text-primary underline-offset-2 hover:underline">
              {s.label}
            </Link>
          ) : (
            s.label
          )}
          {s.asOf ? ` (${formatDay(s.asOf)})` : ""}
        </span>
      ))}
    </p>
  );
}

function Question({
  q,
  questionnaireId,
  canEdit,
}: {
  q: TenderQuestion;
  questionnaireId: string;
  canEdit: boolean;
}) {
  const save = useSetTenderAnswerMutation(questionnaireId);
  // The text being edited, and the text it started from.
  const [edit, setEdit] = useState<{ text: string; base: string } | null>(null);
  const open = needsYou(q);

  async function submit() {
    if (!edit) return;
    try {
      await save.mutateAsync({
        qid: q.id,
        body: { answer: edit.text.trim(), baseAnswer: edit.base },
      });
      setEdit(null);
    } catch (error) {
      notify.fromError(error, "Unable to save answer");
    }
  }

  return (
    <li className="space-y-1.5 border-b border-border-subtle py-3 last:border-0">
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm font-medium">
          {q.ref ? <span className="text-muted-foreground">{q.ref} </span> : null}
          {q.text}
        </p>
        <StatusBadge tone={open ? "warning" : q.status === "approved" ? "success" : "info"}>
          {open ? "Needs you" : q.status === "approved" ? "Approved" : "Filled"}
        </StatusBadge>
      </div>
      {edit ? (
        <div className="space-y-2">
          <textarea
            className="ims-field min-h-[90px]"
            aria-label={`Answer to ${q.text}`}
            value={edit.text}
            disabled={save.isPending}
            onChange={(e) => setEdit({ ...edit, text: e.target.value })}
          />
          <div className="flex gap-2">
            <Button type="button" size="sm" disabled={save.isPending} onClick={() => void submit()}>
              {save.isPending ? <Loader2 className="size-4 animate-spin" /> : null}
              Save
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setEdit(null)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <>
          {q.answer ? (
            <p className="whitespace-pre-wrap text-sm text-muted-foreground">{q.answer}</p>
          ) : null}
          {open && q.gap ? (
            <p className="text-xs text-amber-700 dark:text-amber-400">{q.gap}</p>
          ) : null}
          <Source q={q} />
          {canEdit ? (
            <button
              type="button"
              className="text-xs font-medium text-primary hover:underline"
              onClick={() => setEdit({ text: q.answer, base: q.answer })}
            >
              {q.answer ? "Edit" : "Answer"}
              <span className="sr-only"> {q.text}</span>
            </button>
          ) : null}
        </>
      )}
    </li>
  );
}

function Ring({ filled, total }: { filled: number; total: number }) {
  const r = 33;
  const c = 2 * Math.PI * r;
  return (
    <div
      className="relative size-[72px] shrink-0"
      role="img"
      aria-label={`${filled} of ${total} filled`}
    >
      <svg viewBox="0 0 74 74" aria-hidden>
        <circle cx="37" cy="37" r={r} fill="none" strokeWidth={5} className="stroke-border-subtle" />
        <circle
          cx="37"
          cy="37"
          r={r}
          fill="none"
          strokeWidth={5}
          strokeLinecap="round"
          stroke="currentColor"
          strokeDasharray={`${total ? (c * filled) / total : 0} ${c}`}
          transform="rotate(-90 37 37)"
          className="text-emerald-600 transition-[stroke-dasharray] duration-700 motion-reduce:transition-none dark:text-emerald-400"
        />
      </svg>
      <span aria-hidden className="absolute inset-0 grid place-items-center text-sm font-semibold tabular-nums">
        {filled}/{total}
      </span>
    </div>
  );
}

function Detail({ id, canEdit }: { id: string; canEdit: boolean }) {
  const query = useTenderQuestionnaireQuery(id);
  const draft = useDraftTenderQuestionnaireMutation(id);
  const [sending, setSending] = useState(false);
  const q = query.data;
  if (query.isLoading) return <PageLoader label="Loading questionnaire…" compact />;
  if (!q)
    return (
      <EmptyState
        title="Questionnaire not found"
        description="It may have been removed."
      />
    );
  const p = progress(q);
  const sent = q.status === "submitted";
  const editable = canEdit && !sent && !q.sending;
  // What needs a person comes first; otherwise the buyer's own order.
  const questions = [...q.questions].sort(
    (a, b) => Number(needsYou(b)) - Number(needsYou(a))
  );

  return (
    <div className="grid items-start gap-4 lg:grid-cols-[20rem_minmax(0,1fr)]">
      <section className="space-y-4 rounded-xl border border-border-subtle bg-card p-4">
        <div>
          <p className="text-xs text-muted-foreground">From {q.buyer}</p>
          <h3 className="text-base font-semibold leading-snug">{q.title}</h3>
          <p className="text-sm text-muted-foreground">
            {plural(p.total, "question")}
            {q.due ? ` · due ${formatDay(q.due)}` : ""}
          </p>
        </div>
        <div className="flex items-center gap-4">
          <Ring filled={p.filled} total={p.total} />
          <div className="text-sm">
            <p>{plural(p.fromRecords, "answer")} from your live records</p>
            {p.needs ? (
              <p className="font-medium text-amber-700 dark:text-amber-400">
                {p.needs} {p.needs === 1 ? "needs" : "need"} you
              </p>
            ) : (
              <p className="text-muted-foreground">{p.approved} approved</p>
            )}
          </div>
        </div>
        {sent ? (
          <p className="text-sm font-medium text-emerald-700 dark:text-emerald-400">
            Sent{q.submitted ? ` on ${formatDay(q.submitted)}` : ""}
          </p>
        ) : canEdit ? (
          <div className="flex flex-col gap-2">
            <Button type="button" size="sm" disabled={!p.total} onClick={() => setSending(true)}>
              Approve and send
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!editable || draft.isPending}
              onClick={() =>
                void draft
                  .mutateAsync({})
                  .then(() => notify.success("Answers updated from your records"))
                  .catch((e) => notify.fromError(e, "Unable to draft answers"))
              }
            >
              {draft.isPending ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Sparkles className="size-3.5" />
              )}
              Fill from records
            </Button>
            <p className="text-xs text-muted-foreground">
              Nothing is sent until you approve.
            </p>
          </div>
        ) : null}
        <Link
          to={`/tender?q=${encodeURIComponent(q.id)}&tab=questions`}
          className="block text-sm font-medium text-primary hover:underline"
        >
          Open in Tender Autopilot
        </Link>
      </section>
      <section className="rounded-xl border border-border-subtle bg-card px-4">
        <ul>
          {questions.map((x) => (
            <Question key={x.id} q={x} questionnaireId={q.id} canEdit={editable} />
          ))}
        </ul>
      </section>
      {sending ? <SendDialog q={q} onClose={() => setSending(false)} /> : null}
    </div>
  );
}

const byDue = (a: TenderQuestionnaire, b: TenderQuestionnaire) =>
  Number(a.status === "submitted") - Number(b.status === "submitted") ||
  (a.due ?? "9999").localeCompare(b.due ?? "9999");

export function QuestionnairesPanel({ canEdit }: { canEdit: boolean }) {
  const [params, setParams] = useSearchParams();
  const [importing, setImporting] = useState(false);
  const query = useTenderQuestionnairesQuery();
  if (query.isLoading) return <PageLoader label="Loading questionnaires…" />;
  if (!query.data)
    return (
      <EmptyState
        title="Questionnaires could not be loaded"
        action={
          <Button type="button" size="sm" onClick={() => void query.refetch()}>
            Try again
          </Button>
        }
      />
    );
  const items = query.data.filter((q) => q.kind === "questionnaire").sort(byDue);
  const active = items.find((q) => q.id === params.get("q")) ?? items[0];
  const open = (id: string) => setParams({ tab: "questionnaires", q: id });
  const importButton = canEdit ? (
    <Button type="button" size="sm" onClick={() => setImporting(true)}>
      <Upload className="size-3.5" />
      Import questionnaire
    </Button>
  ) : null;

  return (
    <div className="space-y-4">
      {items.length ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <nav aria-label="Questionnaires" className="flex flex-wrap gap-2">
              {items.map((q) => {
                const p = progress(q);
                return (
                  <button
                    key={q.id}
                    type="button"
                    aria-current={q.id === active?.id ? "true" : undefined}
                    className={cn(
                      "rounded-lg border px-3 py-2 text-left text-sm",
                      q.id === active?.id
                        ? "border-primary bg-primary/5"
                        : "border-border-subtle bg-card hover:bg-muted/50"
                    )}
                    onClick={() => open(q.id)}
                  >
                    <span className="block font-medium">{q.buyer}</span>
                    <span className="block text-xs text-muted-foreground">
                      {q.status === "submitted" ? "Sent" : `${p.filled}/${p.total} filled`}
                    </span>
                  </button>
                );
              })}
            </nav>
            {importButton}
          </div>
          {active ? <Detail key={active.id} id={active.id} canEdit={canEdit} /> : null}
        </>
      ) : (
        <EmptyState
          title="No questionnaires yet"
          description="Upload a buyer's form and ALICE fills what your live records can prove. You approve before anything is sent."
          action={importButton}
        />
      )}
      <TenderImportDialog open={importing} onOpenChange={setImporting} onCreated={open} />
    </div>
  );
}
