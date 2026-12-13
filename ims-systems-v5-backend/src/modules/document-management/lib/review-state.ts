/**
 * R13 (release 4 Dec 2026: "review date passed but no overdue flag"). The
 * review date that applies to a published document is its own, else its
 * folder's (the repository interval rolls forward and is never overdue).
 * Counts, the brief and the front-end badge all use this rule.
 * Mirrored in ims-systems-v5-frontend document-management/lib/review-state.ts.
 */
import { getDocumentTreeModel } from "../repositories/document-tree.model";

export type DocumentReviewState = "overdue" | "due-soon" | "ok" | "none";

export const REVIEW_DUE_SOON_DAYS = 30;

const dayOf = (d: Date) => d.toISOString().slice(0, 10);

export function documentReviewState(
  reviewDate: Date | string | null | undefined,
  today: string
): DocumentReviewState {
  if (!reviewDate) return "none";
  const date = new Date(reviewDate);
  if (Number.isNaN(date.getTime())) return "none";
  const due = dayOf(date);
  if (due < today) return "overdue";
  const days = (Date.parse(`${due}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000;
  return days <= REVIEW_DUE_SOON_DAYS ? "due-soon" : "ok";
}

export type ReviewableDoc = {
  _id: unknown;
  name: string;
  repositoryId: string;
  parentNodeId?: string | null;
  documentData?: {
    reviewDate?: Date | null;
    purpose?: string | null;
    owners?: string[] | null;
  } | null;
};

/**
 * Published documents with the review date that applies to each, loaded
 * with two queries (folders with a date, then the documents), not per row.
 */
export type ReviewedDoc = ReviewableDoc & {
  effectiveReviewDate: Date;
  source: "document" | "folder";
};

export async function listReviewableDocuments(
  organizationId: string
): Promise<ReviewedDoc[]> {
  const model = getDocumentTreeModel();
  const folders = await model
    .find(
      { organizationId, deletedAt: null, type: "folder", "folderData.reviewDate": { $ne: null } },
      { "folderData.reviewDate": 1 }
    )
    .lean()
    .exec();
  const folderDates = new Map<string, Date>();
  for (const f of folders) {
    const date = (f as { folderData?: { reviewDate?: Date | null } }).folderData?.reviewDate;
    if (date) folderDates.set(String(f._id), new Date(date));
  }
  const docs = (await model
    .find(
      {
        organizationId,
        deletedAt: null,
        type: "document",
        status: "Published",
        $or: [
          { "documentData.reviewDate": { $ne: null } },
          ...(folderDates.size ? [{ parentNodeId: { $in: [...folderDates.keys()] } }] : []),
        ],
      },
      {
        name: 1,
        repositoryId: 1,
        parentNodeId: 1,
        "documentData.purpose": 1,
        "documentData.reviewDate": 1,
        "documentData.owners": 1,
      }
    )
    .lean()
    .exec()) as unknown as ReviewableDoc[];
  return docs.flatMap((d): ReviewedDoc[] => {
    const own = d.documentData?.reviewDate ? new Date(d.documentData.reviewDate) : null;
    if (own) return [{ ...d, effectiveReviewDate: own, source: "document" }];
    const inherited = d.parentNodeId ? folderDates.get(String(d.parentNodeId)) : undefined;
    return inherited ? [{ ...d, effectiveReviewDate: inherited, source: "folder" }] : [];
  });
}
