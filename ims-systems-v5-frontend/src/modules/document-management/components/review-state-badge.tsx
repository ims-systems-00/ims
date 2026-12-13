import { StatusBadge } from "@/shared/components/status-badge";
import { formatDocumentDate } from "../lib/format";
import { documentReviewState } from "../lib/review-state";

/** R13: "Review overdue since D" or "Review due D"; nothing when fine. */
export function ReviewStateBadge({
  reviewDate,
  className,
}: {
  reviewDate: string | null | undefined;
  className?: string;
}) {
  const state = documentReviewState(reviewDate);
  if (state === "overdue") {
    return (
      <StatusBadge tone="destructive" className={className}>
        Review overdue since {formatDocumentDate(reviewDate)}
      </StatusBadge>
    );
  }
  if (state === "due-soon") {
    return (
      <StatusBadge tone="warning" className={className}>
        Review due {formatDocumentDate(reviewDate)}
      </StatusBadge>
    );
  }
  return null;
}
