import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as api from "@/modules/tender/api/tender";
import { TenderImportDialog } from "@/modules/tender/components/tender-import-dialog";

const show = (kind?: "tender" | "questionnaire") => {
  const onCreated = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TenderImportDialog open onOpenChange={() => {}} onCreated={onCreated} kind={kind} />
    </QueryClientProvider>,
  );
  return onCreated;
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("TenderImportDialog", () => {
  it("adds a tender pack from Growth as a tender, not a questionnaire", async () => {
    const create = vi.spyOn(api, "createTenderQuestionnaire").mockResolvedValue({ id: "tq-1" } as never);
    const onCreated = show("tender");
    expect(screen.getByRole("heading", { name: "Add a tender pack" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Paste text" }));
    fireEvent.change(screen.getByLabelText("Questions from the pack"), { target: { value: "1.1 Do you hold ISO 9001?" } });
    fireEvent.change(screen.getByLabelText("Buyer"), { target: { value: "Yorkshire Water" } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith("tq-1"));
    expect(create.mock.calls[0]![0]).toMatchObject({ meta: { kind: "tender", buyer: "Yorkshire Water" } });
  });

  it("still imports buyer questionnaires by default", async () => {
    const create = vi.spyOn(api, "createTenderQuestionnaire").mockResolvedValue({ id: "tq-2" } as never);
    show();
    expect(screen.getByRole("heading", { name: "Import questionnaire" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Paste text" }));
    fireEvent.change(screen.getByLabelText("Questionnaire text"), { target: { value: "Q1 Describe your service" } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(create.mock.calls[0]![0]).toMatchObject({ meta: { kind: "questionnaire" } });
  });
});
