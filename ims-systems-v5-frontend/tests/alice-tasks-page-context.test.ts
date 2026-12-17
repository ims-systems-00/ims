/** ALICE on the Tasks page: the module hint, the open task, and suggestions the forced tools answer. */
import { describe, expect, it } from "vitest";
import { buildPageContext, pageContextLabel, suggestedPromptsForModule } from "@/modules/ai/lib/page-context";

const ID = "7a000000000000000000001f";

describe("tasks page context", () => {
  it("hints tasks and passes the open task", () => {
    const open = buildPageContext("/tasks", `?task=${ID}`);
    expect(open.moduleHint).toBe("tasks");
    expect(open.selectedIds).toEqual([{ module: "tasks", id: ID }]);
    expect(pageContextLabel(open)).toBe("Viewing Tasks record");
    const page = buildPageContext("/tasks", "");
    expect(page.selectedIds).toEqual([]);
    expect(pageContextLabel(page)).toBe("On Tasks");
  });

  it("ALICE's one-shot flags do not change the open task", () => {
    expect(buildPageContext("/tasks", `?task=${ID}&nudge=1`).selectedIds).toEqual([{ module: "tasks", id: ID }]);
    expect(buildPageContext("/tasks", "?create=1").selectedIds).toEqual([]);
  });

  it("suggests the questions the forced tools answer", () => {
    const tasks = suggestedPromptsForModule("tasks").join(" ");
    expect(tasks).toMatch(/on my plate this week/);
    expect(tasks).toMatch(/Which tasks are overdue/);
    expect(tasks).toMatch(/hasn't accepted/);
    expect(tasks).toMatch(/gone quiet/);
    expect(tasks).toMatch(/chase today/);
  });
});
