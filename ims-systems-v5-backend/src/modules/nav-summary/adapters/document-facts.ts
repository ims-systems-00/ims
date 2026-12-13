import type { Authorizer } from "../../../security";
import { ForbiddenError } from "../../../shared";
import {
  documentReviewState,
  listReviewableDocuments,
} from "../../document-management/lib/review-state";
import { DOCUMENT_MANAGEMENT_RESOURCE } from "../../document-management/types";
import type { NavFactsProviders } from "../ports";
import { startOfUtcDay } from "./dates";

/** Counts only, organisation-wide, like the Documents overview. */
export function createDocumentFacts(authorizer: Authorizer): NavFactsProviders["documents"] {
  return async (identity) => {
    const organizationId = identity.organizationId!;
    const allowed = await authorizer.allow({
      identity,
      action: "read",
      resourceType: DOCUMENT_MANAGEMENT_RESOURCE,
      organizationId,
    });
    if (!allowed) throw new ForbiddenError();

    // R13: count the review date that applies (own, else the folder's),
    // the same rule as the brief and the document page.
    const docs = await listReviewableDocuments(organizationId);
    const today = startOfUtcDay(new Date()).toISOString().slice(0, 10);
    let pastReview = 0;
    let reviewDueSoon = 0;
    for (const d of docs) {
      const state = documentReviewState(d.effectiveReviewDate, today);
      if (state === "overdue") pastReview += 1;
      else if (state === "due-soon") reviewDueSoon += 1;
    }
    const withReviewDate = docs.length;
    return { withReviewDate, pastReview, reviewDueSoon };
  };
}
