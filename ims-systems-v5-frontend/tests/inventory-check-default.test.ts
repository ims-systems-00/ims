import { describe, expect, it } from "vitest";
import { defaultCheckName } from "@/modules/inventory/components/inventory-checks-panel";

const names = ["Planned maintenance", "Guarding inspection", "Calibration"];

describe("record check opens on the right check type (L3)", () => {
  it("uses the check named in the link", () => {
    expect(defaultCheckName(names, { issues: [] }, "Guarding inspection")).toBe("Guarding inspection");
  });
  it("falls back to the overdue check, not the first type", () => {
    const asset = { issues: [{ severity: "high" as const, code: "overdue", message: "", checkName: "Calibration" }] };
    expect(defaultCheckName(names, asset, null)).toBe("Calibration");
    expect(defaultCheckName(names, asset, "Not a check here")).toBe("Calibration");
  });
  it("uses the first type only when nothing is due", () => {
    expect(defaultCheckName(names, { issues: [] })).toBe("Planned maintenance");
  });
});
