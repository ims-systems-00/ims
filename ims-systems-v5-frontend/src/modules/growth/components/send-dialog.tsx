import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2, Paperclip } from "lucide-react";
import { previewTenderSubmission } from "@/modules/tender/api/tender";
import {
  tenderKeys,
  useApproveTenderAnswersMutation,
  useReleaseTenderSendMutation,
  useSubmitTenderMutation,
  useTenderCertificatesQuery,
} from "@/modules/tender/hooks/use-tender";
import type { TenderQuestionnaire } from "@/modules/tender/types";
import { PageLoader } from "@/shared/components/ims-loader";
import { Button } from "@/shared/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/components/ui/dialog";
import { notify } from "@/shared/lib/toast";
import { plural } from "../lib/format";
import { isReviewable, needsYou } from "../lib/questionnaire";

const STUCK_MS = 10 * 60_000;

type Props = { q: TenderQuestionnaire; onClose: () => void };

/** Approve what was read, see exactly what will go, then send it. */
export function SendDialog({ q, onClose }: Props) {
  const approve = useApproveTenderAnswersMutation(q.id);
  const submit = useSubmitTenderMutation(q.id);
  const release = useReleaseTenderSendMutation(q.id);
  const certs = useTenderCertificatesQuery();
  const [chosen, setChosen] = useState<string[] | undefined>();

  const pendingAnswers = q.questions.filter(isReviewable);
  const unanswered = q.questions.filter(needsYou);
  const toApprove = pendingAnswers.length > 0 || unanswered.length > 0;

  const preview = useQuery({
    queryKey: [...tenderKeys.questionnaire(q.id), "preview", q.rev, chosen],
    queryFn: () => previewTenderSubmission(q.id, chosen),
    enabled: !toApprove,
    staleTime: 0,
    gcTime: 0,
  });
  const p = preview.data;
  const busy = approve.isPending || submit.isPending || release.isPending;

  const files = (certs.data ?? []).filter((c) => c.fileId || c.fileMeta);
  const cited = new Set(
    [
      ...q.questions.flatMap((x) => x.sources ?? []),
      ...(q.requirements ?? []).flatMap((r) => r.evidence ?? []),
    ]
      .filter((s) => s.kind === "certificate")
      .map((s) => s.id)
  );
  const selected =
    chosen ?? files.filter((c) => cited.has(c.id)).map((c) => c.id);

  async function approveAll() {
    try {
      const r = await approve.mutateAsync({
        questionIds: pendingAnswers.map((x) => x.id),
      });
      if (r.skipped)
        notify.error(`${plural(r.skipped, "answer")} could not be approved`);
    } catch (error) {
      notify.fromError(error, "Unable to approve answers");
    }
  }

  async function send() {
    if (!p) return;
    try {
      await submit.mutateAsync({ rev: p.rev, certificateIds: selected });
      notify.success("Questionnaire sent");
      onClose();
    } catch (error) {
      notify.fromError(error, "Unable to send");
      await preview.refetch();
    }
  }

  const stuck =
    p?.sending && Date.now() - Date.parse(p.sending.t) > STUCK_MS;

  return (
    <Dialog open onOpenChange={(open) => (open || busy ? undefined : onClose())}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {toApprove ? "Approve answers" : "Send questionnaire"}
          </DialogTitle>
          <DialogDescription>
            {q.buyer} · {q.title}
          </DialogDescription>
        </DialogHeader>

        {toApprove ? (
          <>
            {unanswered.length ? (
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm">
                <p className="font-medium">
                  {plural(unanswered.length, "question")} still{" "}
                  {unanswered.length === 1 ? "needs" : "need"} you. Answer{" "}
                  {unanswered.length === 1 ? "it" : "them"} before sending.
                </p>
                <ul className="mt-1 list-disc pl-5 text-muted-foreground">
                  {unanswered.slice(0, 5).map((x) => (
                    <li key={x.id}>{x.text}</li>
                  ))}
                </ul>
              </div>
            ) : null}
            {pendingAnswers.length ? (
              <ul className="max-h-[45vh] space-y-3 overflow-y-auto">
                {pendingAnswers.map((x) => (
                  <li key={x.id} className="text-sm">
                    <p className="font-medium">
                      {x.ref ? `${x.ref}. ` : ""}
                      {x.text}
                    </p>
                    <p className="whitespace-pre-wrap text-muted-foreground">
                      {x.answer}
                    </p>
                  </li>
                ))}
              </ul>
            ) : null}
            <DialogFooter>
              <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
                Cancel
              </Button>
              <Button
                type="button"
                disabled={busy || !pendingAnswers.length}
                onClick={() => void approveAll()}
              >
                {approve.isPending ? <Loader2 className="size-4 animate-spin" /> : null}
                Approve {plural(pendingAnswers.length, "answer")}
              </Button>
            </DialogFooter>
          </>
        ) : preview.isError ? (
          <p className="text-sm text-destructive">
            The preview could not be loaded.{" "}
            <button type="button" className="underline" onClick={() => void preview.refetch()}>
              Try again
            </button>
          </p>
        ) : !p ? (
          <PageLoader label="Preparing preview…" compact />
        ) : (
          <>
            {p.sending ? (
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm">
                {stuck
                  ? "An earlier send never confirmed. The buyer may already have it: check with them before sending again."
                  : "This is being sent."}
                {stuck && p.canSend ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="mt-2"
                    disabled={busy}
                    onClick={() =>
                      void release
                        .mutateAsync()
                        .catch((e) => notify.fromError(e, "Unable to unlock"))
                    }
                  >
                    I have checked, unlock
                  </Button>
                ) : null}
              </div>
            ) : null}
            {p.errors.length ? (
              <ul
                role="alert"
                className="list-disc rounded-lg border border-destructive/30 bg-destructive/5 p-3 pl-7 text-sm"
              >
                {p.errors.map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
            ) : null}
            {!p.canSend ? (
              <p className="text-sm text-amber-700 dark:text-amber-400">
                Only an approver can send this.
              </p>
            ) : null}
            <dl className="grid grid-cols-[4.5rem_1fr] gap-y-1 text-sm">
              <dt className="text-muted-foreground">To</dt>
              <dd className="break-all">{p.to || "Not set"}</dd>
              {p.cc ? (
                <>
                  <dt className="text-muted-foreground">Copy</dt>
                  <dd className="break-all">{p.cc}</dd>
                </>
              ) : null}
              <dt className="text-muted-foreground">Subject</dt>
              <dd>{p.subject}</dd>
            </dl>
            <p className="max-h-48 overflow-y-auto whitespace-pre-wrap rounded-lg bg-muted/50 p-3 text-sm">
              {p.body}
            </p>
            <div>
              <p className="text-sm font-medium">Attachments</p>
              <ul className="text-sm text-muted-foreground">
                {p.attachments.map((a) => (
                  <li key={a} className="flex items-center gap-1.5">
                    <Paperclip className="size-3.5" />
                    {a}
                  </li>
                ))}
              </ul>
            </div>
            {files.length ? (
              <fieldset className="space-y-1">
                <legend className="text-sm font-medium">Certificates to attach</legend>
                {files.map((c) => (
                  <label key={c.id} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={selected.includes(c.id)}
                      disabled={busy}
                      onChange={(e) =>
                        setChosen(
                          e.target.checked
                            ? [...selected, c.id]
                            : selected.filter((id) => id !== c.id)
                        )
                      }
                    />
                    {c.name}
                  </label>
                ))}
              </fieldset>
            ) : null}
            <DialogFooter>
              <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
                Cancel
              </Button>
              <Button
                type="button"
                disabled={
                  busy ||
                  preview.isFetching ||
                  !certs.data ||
                  !p.canSend ||
                  Boolean(p.sending) ||
                  p.errors.length > 0
                }
                onClick={() => void send()}
              >
                {submit.isPending ? <Loader2 className="size-4 animate-spin" /> : null}
                Send to {q.buyer}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
