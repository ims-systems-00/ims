import { describe, expect, it } from "vitest";
import { buildNavigationSections } from "@/shared/navigation";
import type { NavItem } from "@/shared/navigation";

function flatten(items: NavItem[]): NavItem[] {
  return items.flatMap((item) => [
    item,
    ...(item.children ? flatten(item.children) : []),
  ]);
}

function allItems() {
  return buildNavigationSections({
    licensedToolkits: null,
    crmLicensed: null,
  }).flatMap((section) => flatten(section.items));
}

describe("buildNavigationSections licence filtering", () => {
  it("shows the full catalogue when no licence filter applies", () => {
    const items = allItems();
    const compliance = items.find((item) => item.id === "compliance");
    expect(compliance?.children?.length).toBeGreaterThan(10);
    expect(items.some((item) => item.id === "crm")).toBe(true);
  });

  it("shows only licensed toolkits and hides CRM when unlicensed", () => {
    const sections = buildNavigationSections({
      licensedToolkits: ["ISO 9001"],
      crmLicensed: false,
    });
    const items = sections.flatMap((section) => flatten(section.items));
    const compliance = items.find((item) => item.id === "compliance");
    expect(compliance?.children?.map((child) => child.href)).toEqual([
      "/compliance/live",
      "/compliance/legal-register",
      "/compliance/journey",
      "/compliance/ISO%209001",
    ]);
    expect(items.some((item) => item.id === "crm")).toBe(false);
    expect(items.some((item) => item.id === "customers")).toBe(false);
  });

  it("shows Live compliance only when an ISO 9001/14001/45001 toolkit is licensed", () => {
    const sections = buildNavigationSections({
      licensedToolkits: ["ISO 27001"],
      crmLicensed: false,
    });
    const items = sections.flatMap((section) => flatten(section.items));
    const compliance = items.find((item) => item.id === "compliance");
    const ids = compliance?.children?.map((child) => child.id);
    expect(ids).not.toContain("compliance-live");
    expect(ids).not.toContain("compliance-legal-register");
    expect(ids).not.toContain("compliance-journey");
  });

  it("hides Compliance entirely when no toolkit is licensed", () => {
    const sections = buildNavigationSections({
      licensedToolkits: [],
      crmLicensed: true,
    });
    const items = sections.flatMap((section) => flatten(section.items));
    expect(items.some((item) => item.id === "compliance")).toBe(false);
    expect(items.some((item) => item.id === "crm")).toBe(true);
  });

  it("places every module in exactly one group", () => {
    const sections = buildNavigationSections({ licensedToolkits: null, crmLicensed: null });
    expect(sections.map((s) => [s.id, s.items.map((i) => i.id)])).toEqual([
      ["core", ["dashboard", "organisation", "partnership", "documents", "compliance"]],
      [
        "growth",
        [
          "growth-won",
          "growth-opportunities",
          "growth-tenders",
          "growth-review",
          "growth-questionnaires",
          "growth-trust",
          "growth-value",
          "growth-setup",
        ],
      ],
      ["modules", ["inventory", "training", "risks", "incidents", "audits", "reviews", "ofi", "suppliers"]],
      ["inbox", ["tasks", "calendar", "notifications"]],
      ["manage", ["crm", "data-import", "activity-log", "report-bug"]],
    ]);
  });
});
