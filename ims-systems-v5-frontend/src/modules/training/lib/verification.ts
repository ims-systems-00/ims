import type { TrainingRecord } from "../types";

/**
 * R2 (release 4 Dec 2026: "result auto-verified by the person entering it").
 * Mirrors needsVerification in the backend training rules.
 */
export type RecordVerification = "verified" | "acknowledged" | "to-verify" | "awaiting";

export function recordVerification(
  r: Pick<TrainingRecord, "toVerify" | "verifiedBy" | "verifiedById" | "acknowledged">
): RecordVerification {
  if (r.toVerify) return "to-verify";
  if (r.acknowledged) return "acknowledged";
  if (r.verifiedById || r.verifiedBy?.trim()) return "verified";
  return "awaiting";
}

/** Why this user may not verify the record, or null when they may. */
export function cannotVerifyReason(
  r: Pick<TrainingRecord, "enteredById">,
  me: string | null | undefined,
  traineeUserId: string | null | undefined
): string | null {
  if (!me) return null;
  if (traineeUserId && traineeUserId === me) return "You can't verify your own training result";
  if (r.enteredById && r.enteredById === me) return "Someone other than the person who entered it verifies it";
  return null;
}
