import { useState } from "react";
import { flushSync } from "react-dom";
import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AppSheet } from "@/shared/components/app-sheet";

const tick = () => new Promise((resolve) => setTimeout(resolve, 30));

/** Same shape as a record drawer with the Analytical Assistant beside it. */
function Harness({ onRecordChange }: { onRecordChange: (open: boolean) => void }) {
  const [step, setStepState] = useState("home");
  // Browsers commit the update before the click reaches `document`; jsdom
  // batches it until afterwards, which would hide the unmounted target.
  const setStep = (next: string) => flushSync(() => setStepState(next));
  return (
    <>
      <AppSheet open onOpenChange={onRecordChange} title="Record">
        <p>Record body</p>
      </AppSheet>
      <AppSheet
        open
        onOpenChange={() => undefined}
        title="Assistant"
        footer={
          step === "home" ? (
            <button key="conduct" onClick={() => setStep("conduct")}>
              Conduct analysis
            </button>
          ) : step === "conduct" ? (
            <button key="start" onClick={() => setStep("running")}>
              <span>Start analysis</span>
            </button>
          ) : (
            <button key="clear">Clear all</button>
          )
        }
      >
        <p>Assistant body</p>
      </AppSheet>
    </>
  );
}

describe("sheet opened over another sheet", () => {
  it("keeps the record open when the clicked button unmounts itself", async () => {
    const user = userEvent.setup();
    const onRecordChange = vi.fn();
    render(<Harness onRecordChange={onRecordChange} />);
    await tick();

    await user.click(screen.getByText("Conduct analysis"));
    await tick();
    await user.click(screen.getByText("Start analysis"));
    await tick();

    expect(screen.getByText("Clear all")).toBeInTheDocument();
    expect(onRecordChange).not.toHaveBeenCalled();
  });

  it("still closes the sheet on a backdrop click", async () => {
    const user = userEvent.setup();
    const onRecordChange = vi.fn();
    render(
      <AppSheet open onOpenChange={onRecordChange} title="Record">
        <p>Record body</p>
      </AppSheet>
    );
    await tick();

    await user.click(document.querySelector(".ims-sheet-overlay")!);
    await waitFor(() => expect(onRecordChange).toHaveBeenCalledWith(false));
  });
});
