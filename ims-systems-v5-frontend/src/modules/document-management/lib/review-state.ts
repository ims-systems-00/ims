import type { DocumentReviewInterval, DocumentTreeNode } from "../types";

/**
 * R13 (release 4 Dec 2026: "review date passed but no overdue flag").
 * Mirrors ims-systems-v5-backend document-management/lib/review-state.ts.
 */
export type DocumentReviewState = "overdue" | "due-soon" | "ok" | "none";

export const REVIEW_DUE_SOON_DAYS = 30;

const dayOf = (value: string | Date) => new Date(value).toISOString().slice(0, 10);

export function documentReviewState(
  reviewDate: string | Date | null | undefined,
  today: string = dayOf(new Date())
): DocumentReviewState {
  if (!reviewDate) return "none";
  const date = new Date(reviewDate);
  if (Number.isNaN(date.getTime())) return "none";
  const due = dayOf(date);
  if (due < today) return "overdue";
  const days = (Date.parse(`${due}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000;
  return days <= REVIEW_DUE_SOON_DAYS ? "due-soon" : "ok";
}

/**
 * The review date that applies: the document's own, else its folder's. A
 * repository interval rolls forward and is never overdue, so it is not used.
 */
export function effectiveReviewDate(
  node: Pick<DocumentTreeNode, "documentData">,
  parentFolder?: Pick<DocumentTreeNode, "folderData"> | null
): { date: string | null; source: "document" | "folder" | null } {
  const own = node.documentData?.reviewDate ?? null;
  if (own) return { date: own, source: "document" };
  const folder = parentFolder?.folderData?.reviewDate ?? null;
  if (folder) return { date: folder, source: "folder" };
  return { date: null, source: null };
}

const INTERVAL_MONTHS: Record<DocumentReviewInterval, number> = {
  Yearly: 12,
  "Half yearly": 6,
  Quarterly: 3,
};

/** Default next review for a "reviewed, no change" outcome (yyyy-mm-dd). */
export function defaultNextReview(
  interval: DocumentReviewInterval | null | undefined,
  today: Date = new Date()
): string {
  const months = (interval && INTERVAL_MONTHS[interval]) || 12;
  const next = new Date(Date.UTC(today.getFullYear(), today.getMonth() + months, today.getDate()));
  return next.toISOString().slice(0, 10);
}
