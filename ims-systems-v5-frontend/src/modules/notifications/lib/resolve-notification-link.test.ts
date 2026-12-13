import { describe, expect, it } from "vitest";
import {
  formatNotificationTime,
  resolveNotificationLink,
} from "./resolve-notification-link";

describe("resolveNotificationLink", () => {
  it("opens the Growth page a reminder points at, and nothing outside Growth", () => {
    const growth = (id: string) =>
      resolveNotificationLink({ screenIdentifier: "growth", referenceType: "notifications", referenceModuleId: "org-1", params: { id } });
    expect(growth("/growth/trust?upload=publicLiability")).toBe("/growth/trust?upload=publicLiability");
    expect(growth("/growth/review/b1")).toBe("/growth/review/b1");
    expect(growth("https://evil.example/growth")).toBe("/growth");
    expect(growth("//evil.example")).toBe("/growth");
    expect(growth("/growthx")).toBe("/growth");
  });

  it("maps task notifications to the tasks route", () => {
    expect(
      resolveNotificationLink({
        screenIdentifier: "task-detail",
        referenceType: "tasks",
        referenceModuleId: "task-1",
        params: {},
      })
    ).toBe("/tasks?task=task-1");
  });

  it("maps live compliance notifications to the owning module page", () => {
    expect(
      resolveNotificationLink({
        screenIdentifier: "live-compliance",
        referenceType: "compliance",
        referenceModuleId: "7.2",
        params: { id: "training" },
      })
    ).toBe("/training");
    expect(
      resolveNotificationLink({
        screenIdentifier: "live-compliance",
        referenceType: "compliance",
        referenceModuleId: "9.3",
        params: { id: null },
      })
    ).toBe("/compliance/live");
  });

  it("prefers params.id over referenceModuleId", () => {
    expect(
      resolveNotificationLink({
        screenIdentifier: "risk-management-detail",
        referenceType: "risks",
        referenceModuleId: "risk-a",
        params: { id: "risk-b" },
      })
    ).toBe("/risks?risk=risk-b");
  });

  it("builds kpi links with optional business unit", () => {
    expect(
      resolveNotificationLink({
        screenIdentifier: "kpi-objectives",
        referenceType: "kpi-objectives",
        referenceModuleId: "kpi-1",
        params: { id: "kpi-1", businessUnitId: "bu-9" },
      })
    ).toBe("/kpi-objectives?kpi=kpi-1&unit=bu-9");
  });

  it("returns null for unknown identifiers", () => {
    expect(
      resolveNotificationLink({
        screenIdentifier: "unknown-screen",
        referenceType: "notifications",
        referenceModuleId: "x",
        params: {},
      })
    ).toBeNull();
  });
});

describe("formatNotificationTime", () => {
  it("returns empty string for invalid dates", () => {
    expect(formatNotificationTime("not-a-date")).toBe("");
  });

  it("returns a relative label for recent timestamps", () => {
    const recent = new Date(Date.now() - 2 * 60_000).toISOString();
    expect(formatNotificationTime(recent)).toBe("2m ago");
  });
});

describe("link notifications (L26)", () => {
  const base = { referenceType: "audits" as const, referenceModuleId: "a1" };
  it("opens the in-app path the notification carries", () => {
    expect(
      resolveNotificationLink({ ...base, screenIdentifier: "link", params: { id: "a1", href: "/audits/internal?audit=a1" } })
    ).toBe("/audits/internal?audit=a1");
  });
  it("ignores links that leave the app and falls back by type", () => {
    expect(
      resolveNotificationLink({ ...base, screenIdentifier: "link", params: { id: "a1", href: "//evil.example" } })
    ).toBe("/audits?audit=a1");
  });
});
