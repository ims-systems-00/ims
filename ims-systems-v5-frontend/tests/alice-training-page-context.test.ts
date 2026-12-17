/** ALICE on the training hub: module hint, the open person, session or course, and suggestions. */
import { describe, expect, it } from "vitest";
import { buildPageContext, pageContextLabel, suggestedPromptsForModule } from "@/modules/ai/lib/page-context";

const ID = "7a0000000000000000160001";

describe("training page context", () => {
  it("hints the training module and passes the open person, session or course", () => {
    const person = buildPageContext("/training", `?view=people&person=${ID}`);
    expect(person.moduleHint).toBe("training");
    expect(person.selectedIds).toEqual([{ module: "training", id: ID }]);
    expect(pageContextLabel(person)).toBe("Viewing Training record");
    expect(buildPageContext("/training", `?view=sessions&session=${ID}`).selectedIds).toEqual([{ module: "training_session", id: ID }]);
    expect(buildPageContext("/training", `?view=courses&course=${ID}`).selectedIds).toEqual([{ module: "training_course", id: ID }]);
    expect(buildPageContext("/training", "?view=matrix").selectedIds).toEqual([]);
    expect(pageContextLabel(buildPageContext("/training", "?view=matrix"))).toBe("On Training");
  });

  it("training params elsewhere are not read as training records", () => {
    expect(buildPageContext("/inventory", `?person=${ID}&session=${ID}`).selectedIds).toEqual([]);
  });

  it("suggests training questions the forced tools answer", () => {
    const prompts = suggestedPromptsForModule("training").join(" ");
    expect(prompts).toMatch(/training gaps/);
    expect(prompts).toMatch(/expires in the next 60 days/);
    expect(prompts).toMatch(/need to book/);
    expect(prompts).toMatch(/ready for the audit/);
    expect(prompts).toMatch(/waiting to be verified/);
    expect(prompts).toMatch(/online courses are overdue/);
  });
});
