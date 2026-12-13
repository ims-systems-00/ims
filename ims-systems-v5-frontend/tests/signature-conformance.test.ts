import { describe, expect, it } from "vitest";
import { signatureConformance } from "@/modules/document-management/lib/signature-conformance";

describe("signatureConformance", () => {
  it("reports no percentage when nobody is invited", () => {
    expect(signatureConformance([])).toEqual({ invited: 0, signed: 0, percent: null });
  });

  it("is signed ÷ invited", () => {
    expect(
      signatureConformance([{ status: "Signed" }, { status: "Pending" }, { status: "Reviewed" }])
    ).toEqual({ invited: 3, signed: 1, percent: 33 });
  });
});
