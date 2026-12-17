/** ALICE on management reviews and KPIs & objectives: module hints, the open record, and suggestions. */
import { describe, expect, it } from "vitest";
import { buildPageContext, pageContextLabel, suggestedPromptsForModule } from "@/modules/ai/lib/page-context";

const ID = "7a00000000000000002c0001";

describe("management reviews and KPIs page context", () => {
  it("hints management reviews and passes the open review", () => {
    const open = buildPageContext("/management-reviews", `?review=${ID}`);
    expect(open.moduleHint).toBe("management_reviews");
    expect(open.selectedIds).toEqual([{ module: "management_review", id: ID }]);
    expect(pageContextLabel(open)).toBe("Viewing Management reviews record");
    const page = buildPageContext("/management-reviews", "");
    expect(page.selectedIds).toEqual([]);
    expect(pageContextLabel(page)).toBe("On Management reviews");
  });

  it("hints KPIs & objectives and passes the linked objective", () => {
    const open = buildPageContext("/kpi-objectives", `?objective=${ID}&edit=1`);
    expect(open.moduleHint).toBe("kpi_objectives");
    expect(open.selectedIds).toEqual([{ module: "kpi_objective", id: ID }]);
    expect(pageContextLabel(buildPageContext("/kpi-objectives", ""))).toBe("On KPIs & objectives");
  });

  it("review= and objective= elsewhere are not reviews or objectives", () => {
    expect(buildPageContext("/documents", `?review=${ID}`).selectedIds).toEqual([]);
    expect(buildPageContext("/training", `?objective=${ID}`).selectedIds).toEqual([]);
  });

  it("suggests the questions the forced tools answer", () => {
    const reviews = suggestedPromptsForModule("management_reviews").join(" ");
    expect(reviews).toMatch(/next management review, and is it overdue/);
    expect(reviews).toMatch(/actions from the last management review are still open/);
    expect(reviews).toMatch(/inputs are not ready/);
    expect(reviews).toMatch(/Prepare the inputs/);
    expect(reviews).toMatch(/ready for 9\.3/);
    const kpis = suggestedPromptsForModule("kpi_objectives").join(" ");
    expect(kpis).toMatch(/List our objectives/);
    expect(kpis).toMatch(/off track/);
    expect(kpis).toMatch(/ready for 6\.2/);
  });
});
