import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { CalendarCheck, Loader2 } from "lucide-react";
// Deep import: document-management's page imports ALICE components too.
import {
  useReviewDocumentsMutation,
  type ReviewManyResult,
} from "@/modules/document-management/hooks/use-document-management";
import { Button } from "@/shared/components/ui/button";
import { Input } from "@/shared/components/ui/input";
import { useSheetAction } from "@/shared/hooks/use-sheet-action";
import { formatDateLong } from "@/shared/lib/format-date";
import { cn } from "@/shared/lib/utils";
import type { AiChatProposal, AiReviewProposalDocument } from "../types-chat";

type AliceReviewProposalCardProps = {
  proposal: AiChatProposal;
  /** Called once the reviews are saved (or the user dismisses the card). */
  onDismiss: () => void;
  className?: string;
};

function docsOf(proposal: AiChatProposal): AiReviewProposalDocument[] {
  const raw = proposal.payload.documents;
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (d): d is AiReviewProposalDocument =>
      Boolean(d) && typeof d === "object" && typeof (d as AiReviewProposalDocument).documentId === "string"
  );
}

const label = (d: { reference: string | null; title: string }) =>
  d.reference ? `${d.reference} ${d.title}` : d.title;

/** "12 Oct 2026": short enough to leave room for the title in the chat. */
function shortDate(day: string): string {
  const d = new Date(`${day}T00:00:00`);
  return Number.isNaN(d.getTime())
    ? day
    : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

function joinNames(names: string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/**
 * ALICE's "mark these documents reviewed, no change" proposal. Nothing is
 * changed until the user clicks; the click covers exactly the documents
 * listed. Each is saved by the Document Management endpoint (which checks
 * the user's rights) and read back before it is counted. The result shows
 * in the module's own outcome popup.
 */
export function AliceReviewProposalCard({ proposal, onDismiss, className }: AliceReviewProposalCardProps) {
  const documents = useMemo(() => docsOf(proposal), [proposal]);
  const today = new Date().toISOString().slice(0, 10);
  const [next, setNext] = useState(String(proposal.payload.nextReviewDate ?? "").slice(0, 10));
  const [error, setError] = useState<string | null>(null);
  const note = typeof proposal.payload.note === "string" ? proposal.payload.note.trim() : "";
  const mutation = useReviewDocumentsMutation();
  const action = useSheetAction();
  const count = documents.length;

  async function confirm() {
    if (!next || next <= today) {
      setError("Choose a next review date after today.");
      return;
    }
    setError(null);
    const result = await action.run("document.review.many", {
      save: () =>
        mutation.mutateAsync({
          documents: documents.map((d) => ({
            documentId: d.documentId,
            repositoryId: d.repositoryId,
            reference: d.reference,
            title: d.title,
          })),
          nextReviewDate: next,
          note: note || undefined,
        }),
      record: { next: formatDateLong(next), note: Boolean(note) },
      fromSaved: (r: ReviewManyResult) => ({
        count: `${r.reviewed.length} document${r.reviewed.length === 1 ? "" : "s"}`,
        reviewedN: String(r.reviewed.length),
        total: String(r.reviewed.length + r.failed.length),
        list: joinNames(r.reviewed.map((d) => d.reference ?? d.title)),
      }),
      // Failures are not "what happened": a red fact, with the reason under the title.
      subtitle: (r: ReviewManyResult) =>
        r.failed.length
          ? r.failed.map((f) => `${f.reference ?? f.title} not changed: ${f.reason}`).join(" · ")
          : undefined,
      facts: (r: ReviewManyResult) =>
        r.failed.length
          ? [
              { label: "Marked reviewed", to: r.reviewed.length, tone: "good" as const },
              { label: "Not changed", to: r.failed.map((f) => f.reference ?? f.title).join(", "), tone: "bad" as const },
            ]
          : [],
      as: (r: ReviewManyResult) => (r.failed.length ? "document.review.many.partial" : undefined),
      stay: true,
      errorMessage: "The documents could not be marked reviewed",
    });
    if (result.status === "saved") onDismiss();
    else if (result.status === "error") {
      setError(result.error instanceof Error ? result.error.message : "Nothing was changed.");
    }
  }

  if (!count) return null;

  return (
    <div
      className={cn("mt-2.5 overflow-hidden rounded-xl border border-border bg-card shadow-sm", className)}
      data-testid="alice-review-proposal"
    >
      <div className="flex items-start gap-2.5 bg-[radial-gradient(120%_120%_at_0%_0%,color-mix(in_srgb,var(--primary)_12%,transparent)_0%,transparent_70%)] px-3 pt-3 pb-2.5">
        <div className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary/12 text-primary">
          <CalendarCheck className="size-3.5" />
        </div>
        <div className="min-w-0">
          <p className="text-[0.8rem] font-semibold leading-tight text-foreground">
            Mark {count === 1 ? "this document" : `these ${count} documents`} reviewed?
          </p>
          <p className="mt-0.5 text-[0.7rem] text-muted-foreground">
            No change needed, so the current versions stay live. Nothing changes until you confirm.
          </p>
        </div>
      </div>

      <ul className="divide-y divide-border/70 border-t border-border/70">
        {documents.map((d) => {
          const due = d.currentReviewDate?.slice(0, 10) ?? null;
          const overdue = Boolean(due && due < today);
          return (
            <li key={d.documentId} className="flex items-baseline gap-2 px-3 py-1.5">
              <Link
                to={d.href}
                className="min-w-0 flex-1 truncate text-xs text-foreground hover:text-primary"
                title={label(d)}
              >
                {d.reference ? (
                  <span className="mr-1.5 font-mono text-[0.68rem] text-muted-foreground">{d.reference}</span>
                ) : null}
                {d.title}
              </Link>
              <span
                className={cn(
                  "shrink-0 text-[0.68rem] tabular-nums",
                  overdue ? "font-medium text-destructive" : "text-muted-foreground"
                )}
              >
                {due ? `${overdue ? "Overdue ·" : "Due"} ${shortDate(due)}` : "No review date"}
              </span>
            </li>
          );
        })}
      </ul>

      <div className="flex items-center gap-2 border-t border-border/70 px-3 py-2">
        <label htmlFor="alice-review-next" className="text-[0.7rem] font-semibold text-muted-foreground">
          Next review
        </label>
        <Input
          id="alice-review-next"
          type="date"
          min={today}
          value={next}
          onChange={(e) => setNext(e.target.value)}
          className="h-7 w-auto px-2 text-xs"
        />
        {note ? (
          <span className="min-w-0 truncate text-[0.68rem] text-muted-foreground" title={note}>
            Note: {note}
          </span>
        ) : null}
      </div>

      {error ? (
        <p role="alert" className="border-t border-border/70 px-3 py-1.5 text-[0.7rem] text-destructive">
          {error}
        </p>
      ) : null}

      <div className="flex items-center justify-end gap-1.5 border-t border-border/70 bg-muted/40 px-3 py-2">
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-7 rounded-lg px-2.5 text-xs"
          disabled={action.pending}
          onClick={onDismiss}
        >
          Dismiss
        </Button>
        <Button
          type="button"
          size="sm"
          className="h-7 rounded-lg px-2.5 text-xs"
          disabled={action.pending}
          onClick={() => void confirm()}
        >
          {action.pending ? <Loader2 className="size-3.5 animate-spin" /> : null}
          Mark {count === 1 ? "reviewed" : `${count} reviewed`}
        </Button>
      </div>
    </div>
  );
}
