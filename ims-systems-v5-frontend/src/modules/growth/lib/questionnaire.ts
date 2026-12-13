import type {
  TenderQuestion,
  TenderQuestionnaire,
} from "@/modules/tender/types";

/** Answers a person can approve by reading them. */
export const isReviewable = (q: TenderQuestion): boolean =>
  ["draft", "accepted", "edited"].includes(q.status) &&
  Boolean(q.answer.trim());

export const needsYou = (q: TenderQuestion): boolean =>
  q.status !== "approved" && !isReviewable(q);

export function progress(q: Pick<TenderQuestionnaire, "questions">) {
  const total = q.questions.length;
  const needs = q.questions.filter(needsYou).length;
  return {
    total,
    needs,
    filled: total - needs,
    approved: q.questions.filter((x) => x.status === "approved").length,
    fromRecords: q.questions.filter((x) => x.live && x.live.answer === x.answer)
      .length,
  };
}
