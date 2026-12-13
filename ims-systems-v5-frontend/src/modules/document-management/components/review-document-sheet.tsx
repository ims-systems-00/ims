import { useEffect, useState } from "react";
import { AppSheet } from "@/shared/components/app-sheet";
import { FormField } from "@/shared/components/form-field";
import { Button } from "@/shared/components/ui/button";
import { Textarea } from "@/shared/components/ui/textarea";
import { useSheetAction } from "@/shared/hooks/use-sheet-action";
import { useReviewDocumentMutation } from "../hooks/use-document-management";
import { formatDocumentDateLong, formatReviewDateDisplay } from "../lib/format";
import { defaultNextReview } from "../lib/review-state";
import type { DocumentReviewInterval, DocumentTreeNode } from "../types";

type Outcome = "no-change" | "new-version";

/**
 * R8 (release 4 Dec 2026: no "Reviewed, no change" action). Review outcome:
 * no change (moves the review date on) or a new version (opens the upload).
 */
export function ReviewDocumentSheet({
  open,
  onOpenChange,
  repositoryId,
  node,
  reviewInterval,
  currentReviewDate,
  onNeedsNewVersion,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  repositoryId: string;
  node: DocumentTreeNode;
  reviewInterval?: DocumentReviewInterval | null;
  currentReviewDate: string | null;
  onNeedsNewVersion: () => void;
}) {
  const mutation = useReviewDocumentMutation(repositoryId);
  const action = useSheetAction();
  const [outcome, setOutcome] = useState<Outcome>("no-change");
  const [next, setNext] = useState(() => defaultNextReview(reviewInterval));
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | undefined>();
  const today = new Date().toISOString().slice(0, 10);

  useEffect(() => {
    if (!open) return;
    setOutcome("no-change");
    setNext(defaultNextReview(reviewInterval));
    setNote("");
    setError(undefined);
  }, [open, reviewInterval]);

  async function handleSave() {
    if (outcome === "new-version") {
      onOpenChange(false);
      onNeedsNewVersion();
      return;
    }
    if (!next || next <= today) {
      setError("Choose a next review date after today");
      return;
    }
    await action.run("document.review", {
      record: { title: node.name, next: formatDocumentDateLong(next), note: Boolean(note.trim()) },
      subtitle: node.reference,
      save: () =>
        mutation.mutateAsync({ nodeId: node.id, nextReviewDate: next, note: note.trim() || undefined }),
      close: () => onOpenChange(false),
      errorMessage: "Unable to record the review",
    });
  }

  return (
    <AppSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Review document"
      description={`${node.reference} ${node.name} · review due ${formatReviewDateDisplay(currentReviewDate)}`}
      footer={
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="button" disabled={action.pending} onClick={() => void handleSave()}>
            {outcome === "new-version" ? "Upload new version" : "Save review"}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Outcome</legend>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="review-outcome"
              value="no-change"
              checked={outcome === "no-change"}
              onChange={() => setOutcome("no-change")}
            />
            Reviewed, no change needed
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="review-outcome"
              value="new-version"
              checked={outcome === "new-version"}
              onChange={() => setOutcome("new-version")}
            />
            It needs a new version
          </label>
        </fieldset>
        {outcome === "no-change" ? (
          <>
            <FormField
              label="Next review"
              htmlFor="review-next"
              required
              error={error}
              description="Every version of this document gets the new date."
            >
              <input
                id="review-next"
                type="date"
                className="ims-field"
                min={today}
                value={next}
                onChange={(event) => {
                  setNext(event.target.value);
                  setError(undefined);
                }}
              />
            </FormField>
            <FormField label="Comment" htmlFor="review-note">
              <Textarea
                id="review-note"
                rows={3}
                maxLength={1000}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            </FormField>
          </>
        ) : (
          <p className="ims-text-meta">
            Upload the changed file as the next version; the review date can be set on it.
          </p>
        )}
      </div>
    </AppSheet>
  );
}
