import { describe, expect, it } from "vitest";
import { snoozeDateIn, snoozeError } from "@/modules/live-compliance/lib/snooze";

// L30: a snooze needs a reason and an end date within 90 days.
describe("snoozeError", () => {
  const today = new Date(2026, 11, 7, 10);
  it("requires a reason and a future date within 90 days", () => {
    expect(snoozeError({ reason: "", until: "2026-12-14" }, today)).toMatch(/why/);
    expect(snoozeError({ reason: "Waiting", until: "" }, today)).toMatch(/when/);
    expect(snoozeError({ reason: "Waiting", until: "2026-12-07" }, today)).toMatch(/after today/);
    expect(snoozeError({ reason: "Waiting", until: "2027-03-08" }, today)).toMatch(/90 days/);
    expect(snoozeError({ reason: "Waiting", until: "2027-03-07" }, today)).toBeNull();
    expect(snoozeDateIn(7, today)).toBe("2026-12-14");
  });
});
