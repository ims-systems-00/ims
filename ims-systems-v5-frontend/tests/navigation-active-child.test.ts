import { describe, expect, it } from "vitest";
import { activeNavChildId, type NavItem } from "@/shared/navigation";

const docs: NavItem[] = [
  { id: "overview", label: "Overview", href: "/documents" },
  { id: "signatures", label: "Signature requests", href: "/documents/signatures" },
  { id: "forms", label: "Forms", href: "/documents/forms" },
];

describe("activeNavChildId", () => {
  it("prefers the most specific matching href", () => {
    expect(activeNavChildId("/documents/signatures", docs)).toBe("signatures");
    expect(activeNavChildId("/documents/forms/abc", docs)).toBe("forms");
  });

  it("falls back to the prefix item for its own pages", () => {
    expect(activeNavChildId("/documents", docs)).toBe("overview");
    expect(activeNavChildId("/documents/folder/42", docs)).toBe("overview");
  });

  it("returns nothing when no item matches", () => {
    expect(activeNavChildId("/risks", docs)).toBeUndefined();
    expect(activeNavChildId("/documents-old", docs)).toBeUndefined();
  });
});
