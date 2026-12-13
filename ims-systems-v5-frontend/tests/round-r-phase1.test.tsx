/**
 * Release 4 Dec 2026, round 3 (R3, R9, R2): incident priority default,
 * confirm before implementing a control, and verification states.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";

vi.mock("@/modules/functional-units/hooks/use-functional-units", () => ({
  useFunctionalUnitsQuery: () => ({ data: { items: [] }, isPending: false }),
}));
vi.mock("@/modules/users/hooks/use-users", () => ({
  useUsersQuery: () => ({ data: { items: [] }, isPending: false }),
}));

import { IncidentForm } from "@/modules/incidents/components/incident-form";
import { ControlStatusForm } from "@/modules/compliance/components/control-status-form";
import type { ControlStatus } from "@/modules/compliance/types";
import {
  cannotVerifyReason,
  recordVerification,
} from "@/modules/training/lib/verification";

function wrap(node: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
}

afterEach(cleanup);

describe("R3 incident report priority", () => {
  it("starts at P3 and explains each priority", () => {
    wrap(<IncidentForm mode="create" formId="f" submitLabel="Report" onSubmit={vi.fn()} />);
    const select = screen.getByDisplayValue("P3: minor injury or near miss") as HTMLSelectElement;
    expect(select.value).toBe("P3");
    expect(screen.getByRole("option", { name: /P1: serious injury or dangerous occurrence \(RIDDOR\)/ })).toBeInTheDocument();
    expect(screen.getByText(/Pick P1 only for RIDDOR-reportable events/)).toBeInTheDocument();
  });
});

describe("R9 implementing a control asks first", () => {
  const control = {
    id: "c1",
    clause: "7.5.2",
    title: "Creating and updating",
    selected: "Selected",
    state: "Not implemented",
    isLocked: false,
  } as unknown as ControlStatus;

  it("confirms before marking Implemented; cancel saves nothing", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(<ControlStatusForm control={control} onSubmit={onSubmit} />);
    await user.selectOptions(screen.getByLabelText(/Status/), "Implemented");
    await user.click(screen.getByRole("button", { name: "Update status" }));
    expect(await screen.findByText(/Mark 7.5.2 Creating and updating as implemented\?/)).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onSubmit).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Update status" }));
    await user.click(await screen.findByRole("button", { name: "Implement" }));
    expect(onSubmit).toHaveBeenCalledWith({ selected: "Selected", state: "Implemented" });
  });

  it("does not ask when nothing is being implemented", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(<ControlStatusForm control={control} onSubmit={onSubmit} />);
    await user.click(screen.getByRole("button", { name: "Update status" }));
    expect(onSubmit).toHaveBeenCalledWith({ selected: "Selected", state: "Not implemented" });
  });
});

describe("R2 training verification states", () => {
  const base = { toVerify: false, verifiedBy: "", verifiedById: null, acknowledged: false };
  it("labels each record honestly", () => {
    expect(recordVerification(base)).toBe("awaiting");
    expect(recordVerification({ ...base, toVerify: true })).toBe("to-verify");
    expect(recordVerification({ ...base, verifiedById: "u2", verifiedBy: "Alex" })).toBe("verified");
    expect(recordVerification({ ...base, verifiedBy: "Legacy name" })).toBe("verified");
    expect(recordVerification({ ...base, acknowledged: true })).toBe("acknowledged");
  });
  it("the trainee and the person who entered it cannot verify", () => {
    expect(cannotVerifyReason({ enteredById: "u1" }, "u1", "u9")).toMatch(/someone other/i);
    expect(cannotVerifyReason({ enteredById: "u1" }, "u9", "u9")).toMatch(/your own/i);
    expect(cannotVerifyReason({ enteredById: "u1" }, "u2", "u9")).toBeNull();
  });
});
