/** ALICE on the legal register: its own module hint, the open duty, and suggestions. */
import { describe, expect, it } from "vitest";
import { buildPageContext, pageContextLabel, suggestedPromptsForModule } from "@/modules/ai/lib/page-context";

const ID = "7a00000000000000001b0001";

describe("legal register page context", () => {
  it("hints the legal register (not the toolkit) and passes the open duty", () => {
    const open = buildPageContext("/compliance/legal-register", `?duty=${ID}`);
    expect(open.moduleHint).toBe("legal_register");
    expect(open.selectedIds).toEqual([{ module: "legal_duty", id: ID }]);
    expect(pageContextLabel(open)).toBe("Viewing Legal register record");
    const page = buildPageContext("/compliance/legal-register", "");
    expect(page.selectedIds).toEqual([]);
    expect(pageContextLabel(page)).toBe("On Legal register");
  });

  it("the rest of Compliance keeps its hint, and duty= elsewhere is not a legal duty", () => {
    expect(buildPageContext("/compliance", "").moduleHint).toBe("compliance");
    expect(buildPageContext("/compliance/toolkits", `?duty=${ID}`).selectedIds).toEqual([]);
    expect(buildPageContext("/training", `?duty=${ID}`).selectedIds).toEqual([]);
  });

  it("suggests the register questions the forced tools answer", () => {
    const prompts = suggestedPromptsForModule("legal_register").join(" ");
    expect(prompts).toMatch(/What legislation applies to us/);
    expect(prompts).toMatch(/overdue for review/);
    expect(prompts).toMatch(/no evidence linked/);
    expect(prompts).toMatch(/changed in the register this year/);
    expect(prompts).toMatch(/ready for the audit \(6\.1\.3 \/ 9\.1\.2\)/);
  });
});
