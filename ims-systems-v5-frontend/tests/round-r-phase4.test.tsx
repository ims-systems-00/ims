/**
 * Release 4 Dec 2026, round 3: R7 (risk equipment from Inventory), R5 (task
 * panel closes on Complete) and R6 (the brief's "Record result" link picks
 * the course).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import type { ReactNode } from "react";

const ME = "dev-stub-user";
const idle = () => ({ mutateAsync: vi.fn(), isPending: false });

vi.mock("@/security", async (orig) => ({
  ...(await orig<object>()),
  useSessionSubjectId: () => ME,
}));
vi.mock("@/modules/users/hooks/use-users", async (orig) => ({
  ...(await orig<object>()),
  useUsersQuery: () => ({ data: { items: [] } }),
  useUserQuery: () => ({ data: undefined }),
}));
vi.mock("@/modules/functional-units/hooks/use-functional-units", async (orig) => ({
  ...(await orig<object>()),
  useFunctionalUnitsQuery: () => ({ data: { items: [] } }),
}));
vi.mock("@/modules/tags-and-categories", async (orig) => ({
  ...(await orig<object>()),
  CategorySelectField: () => null,
}));
vi.mock("@/modules/inventory/hooks/use-inventory", async (orig) => ({
  ...(await orig<object>()),
  useInventoryAssetsQuery: () => ({
    isLoading: false,
    data: { items: [{ id: "a1", tag: "NE-0012", name: "Forklift" }], total: 1 },
  }),
}));

const completeTask = vi.fn().mockResolvedValue({});
vi.mock("@/modules/tasks/hooks/use-tasks", async (orig) => ({
  ...(await orig<object>()),
  useTaskQuery: () => ({
    isLoading: false,
    data: {
      id: "t1",
      organizationId: "o1",
      reference: "TSK-0001",
      name: "Check extinguishers",
      description: "Monthly",
      dueDate: new Date().toISOString(),
      priority: "Medium",
      teamPriority: false,
      assignees: [{ userId: ME, acceptance: "Accepted" }],
      status: "In progress",
      completedBy: null,
      completedOn: null,
      attachments: [],
      activity: [],
      createdBy: ME,
      createdOn: new Date().toISOString(),
      updatedBy: null,
      updatedOn: null,
      nextNudgeAt: null,
      deletedAt: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
  }),
  useCompleteTaskMutation: () => ({ mutateAsync: completeTask, isPending: false }),
  useAcceptTaskMutation: idle,
  useCreateTaskMutation: idle,
  useDeclineTaskMutation: idle,
  useDeleteTaskMutation: idle,
  useNudgeTaskMutation: idle,
  useRemoveTaskAttachmentMutation: idle,
  useUpdateTaskMutation: idle,
}));
vi.mock("@/modules/activities", async (orig) => ({
  ...(await orig<object>()),
  ActivityTimeline: () => null,
}));

vi.mock("@/modules/training/hooks/use-training", async (orig) => ({
  ...(await orig<object>()),
  usePersonQuery: () => ({ data: { id: "p1", name: "T. Begum", roles: [], sites: [], status: "Active" } }),
  useRolesQuery: () => ({ data: [] }),
  useCompetenciesQuery: () => ({
    data: [
      { id: "c1", name: "Manual handling", archived: false },
      { id: "c2", name: "RPE face-fit test", archived: false },
    ],
  }),
  useTrainingSettingsQuery: () => ({ data: { sites: [], providers: [] } }),
  useRecordsQuery: () => ({ data: [] }),
  useCreatePersonMutation: idle,
  useUpdatePersonMutation: idle,
  useMarkLeaverMutation: idle,
  useIssueSelfTokenMutation: idle,
  useCreateRecordMutation: idle,
  useVerifyRecordMutation: idle,
}));

const { RiskForm } = await import("@/modules/risks/components/risk-form");
const { TaskSheet } = await import("@/modules/tasks/components/task-sheet");
const { TrainingPersonSheet } = await import("@/modules/training/components/training-person-sheet");

function wrap(node: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>{node}</MemoryRouter>
    </QueryClientProvider>
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("R7 related equipment", () => {
  it("lists Inventory (NE-) assets for any risk type", () => {
    wrap(<RiskForm mode="create" formId="f" submitLabel="Raise" onSubmit={vi.fn()} />);
    const field = screen.getByLabelText("Related equipment");
    expect(within(field).getByRole("option", { name: "NE-0012 Forklift" })).toBeInTheDocument();
    expect(screen.getByText("From the Inventory register (NE- assets)")).toBeInTheDocument();
  });

  it("keeps an old register link visible rather than dropping it", () => {
    wrap(
      <RiskForm
        mode="edit"
        formId="f"
        submitLabel="Save"
        onSubmit={vi.fn()}
        initialRisk={
          {
            assetId: "hd-legacy",
            type: "Hardware",
            title: "x",
            description: "y",
            currentScore: { likelihood: 2, consequence: 2, total: 4 },
            mitigated: { status: false },
            accepted: { status: false },
            escalated: { status: false },
          } as never
        }
      />
    );
    expect(screen.getByLabelText("Related equipment")).toHaveDisplayValue("Old register asset (not in Inventory)");
  });
});

describe("R5 task panel", () => {
  it("Complete closes the panel", async () => {
    const onOpenChange = vi.fn();
    wrap(
      <TaskSheet open mode="view" taskId="t1" subjectId={ME} onOpenChange={onOpenChange} onModeChange={vi.fn()} />
    );
    await userEvent.click(screen.getByRole("button", { name: /^Complete$/ }));
    await userEvent.click(await screen.findByRole("button", { name: "Mark complete" }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(completeTask).toHaveBeenCalledWith("t1");
  });
});

describe("R6 record result link", () => {
  it("?person=&record= opens Records with the course chosen", async () => {
    wrap(
      <TrainingPersonSheet
        open
        mode="view"
        personId="p1"
        recordCid="c2"
        onOpenChange={vi.fn()}
        onModeChange={vi.fn()}
      />
    );
    const competency = () =>
      screen.getByText("Competency", { selector: "label" }).parentElement!.querySelector("select")!;
    await waitFor(() => expect(competency()).toHaveDisplayValue("RPE face-fit test"));
  });
});
