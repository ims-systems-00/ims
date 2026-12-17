/** ALICE on the inventory page: module hint, the open asset or stock item, and suggestions. */
import { describe, expect, it } from "vitest";
import { buildPageContext, pageContextLabel, suggestedPromptsForModule } from "@/modules/ai/lib/page-context";

describe("inventory page context", () => {
  it("hints the inventory module and passes the open asset and stock item", () => {
    const ctx = buildPageContext("/inventory", "?asset=a00000000000000000000007&tab=checks");
    expect(ctx.moduleHint).toBe("inventory");
    expect(ctx.selectedIds).toEqual([{ module: "inventory", id: "a00000000000000000000007" }]);
    expect(pageContextLabel(ctx)).toBe("Viewing Inventory record");
    expect(buildPageContext("/inventory", "?view=stock&stock=s1").selectedIds).toEqual([{ module: "inventory_stock", id: "s1" }]);
  });

  it("an asset param elsewhere is not read as an inventory record", () => {
    expect(buildPageContext("/risks", "?asset=x").selectedIds).toEqual([]);
  });

  it("suggests inventory questions", () => {
    expect(suggestedPromptsForModule("inventory").join(" ")).toMatch(/inspections are overdue/);
  });
});
