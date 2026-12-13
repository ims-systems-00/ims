import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MeasureLabel } from "@/shared/components/measure-label";
import { COMPLIANCE_MEASURES } from "@/shared/lib/compliance-measures";

describe("compliance percentages are always named (L14)", () => {
  afterEach(cleanup);

  it("the two measures have distinct names and explanations", () => {
    const { auditReady, selfAssessed } = COMPLIANCE_MEASURES;
    expect(auditReady.label).toBe("Audit-ready (live)");
    expect(selfAssessed.label).toBe("Self-assessed controls");
    expect(auditReady.hint).not.toBe(selfAssessed.hint);
  });

  it("shows the name with its explanation on hover and for screen readers", () => {
    render(<MeasureLabel measure="auditReady" prefix="72%" />);
    const label = screen.getByTitle(COMPLIANCE_MEASURES.auditReady.hint);
    expect(label).toHaveTextContent("72% Audit-ready (live)");
    expect(label).toHaveTextContent(/checked automatically/i);
  });
});
