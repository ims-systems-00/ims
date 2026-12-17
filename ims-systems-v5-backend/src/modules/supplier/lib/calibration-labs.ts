/**
 * Which ASL suppliers count as approved calibration labs. One rule, used by
 * the inventory module (the calibration-lab picker) and by ALICE, so the two
 * can never disagree.
 *
 * A lab is approved when it is in the "Calibration / test" category, its
 * status is Approved or Conditional, and it holds a "UKAS schedule" document
 * with no expiry date or one that has not passed.
 */
import type { AslSupplier } from "../types";

export const CALIBRATION_LAB_CATEGORY = "Calibration / test";
export const UKAS_SCHEDULE_DOC = "UKAS schedule";

export type CalibrationLabVerdict = {
  approved: boolean;
  /** Why not, in plain words (empty when approved). */
  reason: string;
  /** Latest UKAS schedule expiry, or null (none held, or no expiry date). */
  ukasExpiry: string | null;
};

type LabFields = Pick<AslSupplier, "cat" | "status" | "docs">;

export function calibrationLabVerdict(s: LabFields, todayIso: string): CalibrationLabVerdict {
  const schedules = s.docs.filter((d) => d.type === UKAS_SCHEDULE_DOC);
  const valid = schedules.filter((d) => !d.exp || d.exp >= todayIso);
  const ukasExpiry =
    schedules
      .map((d) => d.exp)
      .filter((e): e is string => Boolean(e))
      .sort()
      .at(-1) ?? null;
  if (s.cat !== CALIBRATION_LAB_CATEGORY) {
    return { approved: false, reason: `not in the "${CALIBRATION_LAB_CATEGORY}" category`, ukasExpiry };
  }
  if (s.status !== "Approved" && s.status !== "Conditional") {
    return { approved: false, reason: `status is ${s.status}`, ukasExpiry };
  }
  if (!schedules.length) return { approved: false, reason: "no UKAS schedule on file", ukasExpiry };
  if (!valid.length) return { approved: false, reason: `UKAS schedule expired ${ukasExpiry}`, ukasExpiry };
  return { approved: true, reason: "", ukasExpiry: valid.some((d) => !d.exp) ? null : ukasExpiry };
}

export function isApprovedCalibrationLab(s: LabFields, todayIso: string): boolean {
  return calibrationLabVerdict(s, todayIso).approved;
}
