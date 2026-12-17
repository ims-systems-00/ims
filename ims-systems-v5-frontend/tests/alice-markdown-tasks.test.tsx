import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AliceMarkdown } from "@/modules/ai/components/alice-markdown";
import { isActionableItem, MAX_TASK_ITEMS } from "@/modules/ai/lib/task-candidates";

const renderMd = (md: string, onCreate = vi.fn()) => {
  render(
    <MemoryRouter>
      <AliceMarkdown onCreateTaskFromListItem={onCreate}>{md}</AliceMarkdown>
    </MemoryRouter>
  );
  return onCreate;
};
afterEach(cleanup);
const buttons = () => screen.queryAllByRole("button", { name: /create task/i });

describe("Create task buttons in ALICE answers", () => {
  it("shows none on a list of facts", () => {
    renderMd(
      "Four NCs are overdue:\n\n- AUD-001 — Loading bay audit, due 3 Nov\n- AUD-003 — Obsolete procedure in use\n- AUD-004 — Calibration records missing\n- AUD-007 — Blocked fire exit"
    );
    expect(buttons()).toHaveLength(0);
  });

  it("shows them only on action items, at most three", () => {
    renderMd(
      [
        "What to fix first:",
        "",
        "1. **Fix first:** Calibrate the two micrometers and file the certificates.",
        "2. Schedule the overdue AUD-013 internal audit.",
        "3. The 9.2 gap is graded as a likely major NC.",
        "4. Review the audit programme so every unit is covered.",
        "5. Assign an owner to OFI-010.",
        "6. Train auditors on clause 7.5.3.",
      ].join("\n")
    );
    expect(buttons()).toHaveLength(MAX_TASK_ITEMS);
  });

  it("passes the item text to the handler", () => {
    const onCreate = renderMd("- Schedule the overdue AUD-013 internal audit.");
    fireEvent.click(buttons()[0]!);
    expect(onCreate).toHaveBeenCalledWith("Schedule the overdue AUD-013 internal audit.");
  });

  it("ignores nested items", () => {
    renderMd("- Overdue audits\n  - Schedule AUD-013 for next week\n  - Book a date for AUD-014");
    expect(buttons()).toHaveLength(0);
  });

  it("shows nothing without a handler", () => {
    render(
      <MemoryRouter>
        <AliceMarkdown>{"- Schedule the overdue AUD-013 internal audit."}</AliceMarkdown>
      </MemoryRouter>
    );
    expect(buttons()).toHaveLength(0);
  });

  it("recognises action wording", () => {
    expect(isActionableItem("Review the audit programme")).toBe(true);
    expect(isActionableItem("Next step — book a racking inspection")).toBe(true);
    expect(isActionableItem("AUD-012 is in 75 days")).toBe(false);
    expect(isActionableItem("Two likely major NCs")).toBe(false);
    expect(isActionableItem("Fix")).toBe(false);
  });
});
