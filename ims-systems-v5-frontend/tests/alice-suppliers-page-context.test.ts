/** ALICE on the supplier hub: module hint, the open supplier, and suggestions. */
import { describe, expect, it } from "vitest";
import { buildPageContext, pageContextLabel, suggestedPromptsForModule } from "@/modules/ai/lib/page-context";

describe("supplier page context", () => {
  it("hints the suppliers module and passes the open supplier", () => {
    const ctx = buildPageContext("/suppliers", "?supplier=7a0000000000000000100011&tab=documents");
    expect(ctx.moduleHint).toBe("suppliers");
    expect(ctx.selectedIds).toEqual([{ module: "suppliers", id: "7a0000000000000000100011" }]);
    expect(pageContextLabel(ctx)).toBe("Viewing Suppliers record");
    expect(buildPageContext("/suppliers", "?view=documents").selectedIds).toEqual([]);
  });

  it("a supplier param elsewhere is not read as a supplier", () => {
    expect(buildPageContext("/inventory", "?supplier=x").selectedIds).toEqual([]);
  });

  it("suggests supplier list questions", () => {
    const prompts = suggestedPromptsForModule("suppliers").join(" ");
    expect(prompts).toMatch(/documents have expired/);
    expect(prompts).toMatch(/evaluations are overdue/);
    expect(prompts).toMatch(/ready for the audit/);
  });
});
