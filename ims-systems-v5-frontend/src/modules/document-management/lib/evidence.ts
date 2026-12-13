import type { DocumentEvidenceType } from "../types";

/** "" = not answered yet; "later" = the user chose to let ALICE suggest. */
export type EvidenceTypeChoice = DocumentEvidenceType | "later" | "";

export function evidenceChoiceToValue(
  choice: EvidenceTypeChoice
): DocumentEvidenceType | null {
  return choice === "" || choice === "later" ? null : choice;
}
