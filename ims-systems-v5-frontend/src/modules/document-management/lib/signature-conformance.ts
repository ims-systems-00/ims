import type { DocumentSignature } from "../types";

/** Conformance = signed ÷ invited. `percent` is null when nobody is invited. */
export function signatureConformance(
  signatures: Pick<DocumentSignature, "status">[]
): { invited: number; signed: number; percent: number | null } {
  const invited = signatures.length;
  const signed = signatures.filter((s) => s.status === "Signed").length;
  return {
    invited,
    signed,
    percent: invited === 0 ? null : Math.floor((signed / invited) * 100),
  };
}
