import { describe, expect, it } from "vitest";
import {
  describeValue,
  fieldLabel,
  formatDuration,
  formatWhen,
  timeAgo,
} from "@/modules/activity-log/lib/field-format";

describe("activity log field formatting", () => {
  it("labels raw field paths in words", () => {
    expect(fieldLabel("resolved.status")).toBe("Resolved");
    expect(fieldLabel("resolved.by")).toBe("Resolved by");
    expect(fieldLabel("resolved.on")).toBe("Resolved on");
    expect(fieldLabel("resolutionTimeMs")).toBe("Time to resolve");
    expect(fieldLabel("resolution")).toBe("Resolution notes");
    expect(fieldLabel("currentScore.likelihood")).toBe("Current score likelihood");
    expect(fieldLabel("nextReviewDate")).toBe("Next review");
    expect(fieldLabel("title")).toBe("Title");
  });

  it("turns stored values into readable ones", () => {
    expect(describeValue("resolved.status", "false")).toEqual({ kind: "text", text: "No" });
    expect(describeValue("resolved.status", "true")).toEqual({ kind: "text", text: "Yes" });
    expect(describeValue("resolved.by", "6ad82eb2ee525bd237a15bb4")).toEqual({
      kind: "user",
      id: "6ad82eb2ee525bd237a15bb4",
    });
    expect(describeValue("businessUnitId", "6ad82eb2ee525bd237a15bb4").kind).toBe("unit");
    expect(describeValue("source.moduleId", "6ad82eb2ee525bd237a15bb4")).toEqual({
      kind: "text",
      text: "Linked record",
    });
    expect(describeValue("resolved.on", "2026-12-08")).toEqual({ kind: "text", text: "8 Dec 2026" });
    expect(describeValue("resolutionTimeMs", "13755498344")).toEqual({
      kind: "text",
      text: "159 days, 4 hours",
    });
    expect(describeValue("resolved.by", null)).toEqual({ kind: "empty" });
    expect(describeValue("investigation.status", "in_progress")).toEqual({ kind: "text", text: "In progress" });
    expect(describeValue("resolution", "done")).toEqual({ kind: "text", text: "done" });
  });

  it("formats durations and times", () => {
    expect(formatDuration(30_000)).toBe("Less than a minute");
    expect(formatDuration(3 * 3_600_000 + 12 * 60_000)).toBe("3 hours, 12 minutes");
    expect(formatDuration(86_400_000)).toBe("1 day");
    expect(formatWhen("2026-12-08T19:57:01")).toBe("Tuesday, 8 December 2026 at 19:57");
    const now = new Date("2026-12-08T20:00:00Z");
    expect(timeAgo("2026-12-08T19:59:50Z", now)).toBe("just now");
    expect(timeAgo("2026-12-08T17:00:00Z", now)).toBe("3 hours ago");
  });
});
