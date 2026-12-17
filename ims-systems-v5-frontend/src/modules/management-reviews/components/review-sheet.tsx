import { useSheetAction } from "@/shared/hooks/use-sheet-action";
import { useState } from "react";
import { AppSheet } from "@/shared/components/app-sheet";
import { ConfirmDialog } from "@/shared/components/confirm-dialog";
import { Button } from "@/shared/components/ui/button";
import { isApiClientError } from "@/shared/lib/http/errors";
import { formatDate } from "@/shared/lib/format-date";
import { signalSetupEvent } from "@/modules/setup-guide";
import {
  useCompleteManagementReviewMutation,
  useCreateManagementReviewMutation,
  useDeleteManagementReviewMutation,
  useManagementReviewQuery,
  useUpdateManagementReviewMutation,
} from "../hooks/use-management-reviews";
import type {
  CreateManagementReviewInput,
  UpdateManagementReviewInput,
} from "../types";
import { ReviewDetails, ReviewDetailsLoading } from "./review-details";
import { ReviewForm, ReviewFormActions } from "./review-form";
import { useCelebrate } from "@/shared/celebrate";
import { useAliceDraftStore, useReviewDraft } from "@/modules/ai";

const reviewHref = (id: string) => `/management-reviews?review=${encodeURIComponent(id)}`;

export type ReviewSheetMode = "create" | "view" | "edit";

type ReviewSheetProps = {
  open: boolean;
  mode: ReviewSheetMode;
  reviewId?: string | null;
  onOpenChange: (open: boolean) => void;
  onModeChange: (mode: ReviewSheetMode) => void;
  onCreated?: (count: number) => void;
  onDeleted?: () => void;
};

/**
 * Reusable create / view / edit sheet for Management Reviews.
 */
export function ReviewSheet({
  open,
  mode,
  reviewId,
  onOpenChange,
  onModeChange,
  onCreated,
  onDeleted,
}: ReviewSheetProps) {
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [completeOpen, setCompleteOpen] = useState(false);

  const reviewQuery = useManagementReviewQuery(
    mode === "create" ? undefined : (reviewId ?? undefined)
  );
  const createMutation = useCreateManagementReviewMutation();
  const updateMutation = useUpdateManagementReviewMutation(reviewId ?? "");
  const deleteMutation = useDeleteManagementReviewMutation();
  const completeMutation = useCompleteManagementReviewMutation();
  const c = useCelebrate();
  const action = useSheetAction();
  // ALICE drafts land in the app's own forms; nothing is saved until the user saves.
  const createDraft = useReviewDraft(["create_management_review"]);
  const editDraft = useReviewDraft(["update_management_review"], reviewId ?? null);
  const markDraftSaved = useAliceDraftStore((s) => s.markSaved);

  const review = reviewQuery.data;
  const pending =
    createMutation.isPending ||
    updateMutation.isPending ||
    deleteMutation.isPending ||
    completeMutation.isPending;

  const completed = Boolean(review?.completed.status);
  const canComplete =
    Boolean(review) &&
    !completed &&
    review != null &&
    new Date(review.date).getTime() <= Date.now();

  async function handleCreate(
    values: CreateManagementReviewInput | UpdateManagementReviewInput
  ) {
    const result = await action.run("review.schedule", {
      save: () => createMutation.mutateAsync(values as CreateManagementReviewInput),
      fromSaved: (saved) => {
        const first = saved.items[0];
        const count = saved.items.length;
        const people = first?.attendees.length ?? 0;
        return {
          ref:
            count > 1
              ? `${first?.reference ?? ""} and ${count - 1} more`
              : first?.reference,
          repeats: count > 1,
          interval: first?.interval.toLowerCase(),
          count,
          attendees: people
            ? people === 1
              ? "1 attendee was"
              : `${people} attendees were`
            : undefined,
          date: first ? formatDate(first.date) : undefined,
        };
      },
      subtitle: (saved) => saved.items[0]?.title,
      close: () => onOpenChange(false),
      // The "Scheduled" stamp on the new row plays once the popup closes.
      afterOutcome: (saved) => onCreated?.(saved.items.length),
      errorMessage: "Unable to schedule management review",
    });
    if (result.status !== "saved") return;
    const first = result.saved.items[0];
    if (createDraft && first) {
      markDraftSaved(createDraft.key, { reference: first.reference, href: reviewHref(first.id) });
    }
    signalSetupEvent("reviews.scheduled");
  }

  async function handleUpdate(
    values: CreateManagementReviewInput | UpdateManagementReviewInput
  ) {
    const result = await action.run("review.update", {
      save: () => updateMutation.mutateAsync(values as UpdateManagementReviewInput),
      close: () => onModeChange("view"),
      errorMessage: "Unable to update management review",
      stay: true,
    });
    if (result.status === "saved" && editDraft) {
      markDraftSaved(editDraft.key, { reference: result.saved.reference, href: reviewHref(result.saved.id) });
    }
  }

  async function confirmDelete() {
    if (!reviewId) return;
    const result = await action.run("review.delete", {
      save: () => deleteMutation.mutateAsync(reviewId),
      confirmed: true,
      record: { ref: review?.reference },
      subtitle: review?.title,
      close: () => {
        setDeleteOpen(false);
        onDeleted?.();
        onOpenChange(false);
      },
      errorMessage: "Unable to delete management review",
      stay: true,
    });
    if (result.status === "error") setDeleteOpen(false);
  }

  async function confirmComplete() {
    if (!reviewId) return;
    // The ConfirmDialog has already asked.
    const result = await action.run("review.complete", {
      save: () => completeMutation.mutateAsync(reviewId),
      confirmed: true,
      fromSaved: (done) => {
        const files = done.minutes.length;
        return {
          ref: done.reference,
          inputsReady: done.inputs.length ? done.inputs.filter((i) => i.ready).length : undefined,
          inputsTotal: done.inputs.length || undefined,
          minutesFiles: files ? (files === 1 ? "1 file" : `${files} files`) : undefined,
          noMinutes: files === 0,
        };
      },
      subtitle: (done) => done.title,
      close: () => {
        setCompleteOpen(false);
        onOpenChange(false);
      },
      // After the popup: the list row glows with a "Completed" stamp and the points fly.
      afterOutcome: (done) =>
        c.medium(c.target(done.id), { stamp: "Completed", points: true }),
      errorMessage: "Unable to complete management review",
      stay: true,
    });
    if (result.status === "error") setCompleteOpen(false);
  }

  const title =
    mode === "create"
      ? "Schedule management review"
      : mode === "edit"
        ? "Edit management review"
        : review
          ? review.title
          : "Management review";

  const description =
    mode === "create"
      ? "Schedule one or more management review meetings across a chosen interval."
      : mode === "edit"
        ? completed
          ? "This review is completed and cannot be edited."
          : "Update title, schedule, privacy, and attendees. Interval and business unit stay fixed."
        : review?.reference;

  const formId = mode === "create" ? "review-create" : "review-edit";

  return (
    <>
      <AppSheet
        open={open}
        onOpenChange={onOpenChange}
        title={title}
        description={description}
        dataTour="reviews.sheet"
        footer={
          mode === "create" ? (
            <ReviewFormActions
              formId={formId}
              submitLabel="Schedule review"
              pending={pending}
              onCancel={() => onOpenChange(false)}
              highlight={Boolean(createDraft)}
            />
          ) : mode === "edit" ? (
            completed ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => onModeChange("view")}
              >
                Back
              </Button>
            ) : (
              <ReviewFormActions
                formId={formId}
                submitLabel="Save"
                pending={pending}
                onCancel={() => onModeChange("view")}
                highlight={Boolean(editDraft)}
              />
            )
          ) : review ? (
            <>
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
              >
                Close
              </Button>
              {!completed ? (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                    disabled={pending}
                    onClick={() => setDeleteOpen(true)}
                  >
                    Delete
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={pending || !canComplete}
                    title={
                      !canComplete
                        ? "Cannot complete before the schedule date"
                        : undefined
                    }
                    onClick={() => setCompleteOpen(true)}
                  >
                    Complete
                  </Button>
                  <Button type="button" onClick={() => onModeChange("edit")}>
                    Edit
                  </Button>
                </>
              ) : null}
            </>
          ) : null
        }
      >
        {mode === "create" ? (
          <ReviewForm
            mode="create"
            formId={formId}
            pending={pending}
            hideActions
            submitLabel="Schedule review"
            onSubmit={handleCreate}
            draft={createDraft}
          />
        ) : null}

        {mode !== "create" && reviewQuery.isLoading ? (
          <ReviewDetailsLoading />
        ) : null}

        {mode !== "create" && reviewQuery.isError ? (
          <p className="ims-alert ims-alert-error" role="alert">
            {isApiClientError(reviewQuery.error)
              ? reviewQuery.error.message
              : "Unable to load management review"}
          </p>
        ) : null}

        {mode === "view" && review ? <ReviewDetails review={review} /> : null}

        {mode === "edit" && review ? (
          completed ? (
            <p className="ims-alert ims-alert-info" role="status">
              This management review has been completed and cannot be updated.
            </p>
          ) : (
            <ReviewForm
              mode="edit"
              formId={formId}
              pending={pending}
              hideActions
              initialReview={review}
              submitLabel="Save"
              onSubmit={handleUpdate}
              draft={editDraft}
            />
          )
        ) : null}
      </AppSheet>

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Delete this management review?"
        description="The review will be removed from the register. Linked tasks sourced from this review will also be removed."
        confirmLabel="Delete review"
        pending={deleteMutation.isPending}
        onConfirm={() => void confirmDelete()}
      />

      <ConfirmDialog
        open={completeOpen}
        onOpenChange={setCompleteOpen}
        title="Complete this management review?"
        description="This management review will be completed and become read-only."
        confirmLabel="Mark completed"
        tone="default"
        pending={completeMutation.isPending || action.pending}
        onConfirm={() => void confirmComplete()}
      />
    </>
  );
}

export { ReviewSheet as ReviewDetailsSheet };
