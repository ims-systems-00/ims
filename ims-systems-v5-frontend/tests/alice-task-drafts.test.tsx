/**
 * ALICE × Tasks UI: each task draft card opens the Tasks page. A create draft
 * prefills the create sheet (name, description, due date, priority, assignees
 * or team, source); an edit draft prefills the edit form; complete and nudge
 * ring that button. ALICE never saves: the user presses Create task, Save,
 * Complete (and confirms) or Nudge, and the card then shows what was saved.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { ThemeProvider } from "@/shared/theme";
import { ConfirmHost } from "@/shared/components/confirm-host";
import { AliceProposalCard } from "@/modules/ai/components/alice-proposal-card";
import { registerDraftKey, useAliceDraftStore } from "@/modules/ai/store/use-alice-draft-store";
import type { AiChatProposal, AliceRegisterDraft } from "@/modules/ai/types-chat";
import { TasksListPage } from "@/modules/tasks";
import * as tasksApi from "@/modules/tasks/api/tasks";
import type { Task } from "@/modules/tasks/types";
import * as usersApi from "@/modules/users/api/users";
import * as fuApi from "@/modules/functional-units/api/functional-units";
import { DEV_STUB_IDENTITY } from "@/security";

vi.mock("@/shared/lib/env", () => ({
  loadPublicEnv: () => ({
    VITE_API_BASE_URL: "http://127.0.0.1:3001/api/v1",
    VITE_SECURITY_PROVIDER: "development-stub",
    VITE_AUTH0_DOMAIN: "",
    VITE_AUTH0_CLIENT_ID: "",
    VITE_AUTH0_AUDIENCE: "",
    VITE_AUTH0_ORGANIZATION_ID: "",
    VITE_ONLYOFFICE_URL: "http://localhost:8088",
  }),
}));

afterEach(() => {
  cleanup();
  useAliceDraftStore.setState({ active: null, saved: {} });
  vi.restoreAllMocks();
});

const NOW = new Date().toISOString();
const ME = DEV_STUB_IDENTITY.subjectId;
const TASK_ID = "7a000000000000000000001f";
const OTHER_TASK_ID = "7a0000000000000000000020";
const RISK_ID = "2b0000000000000000000001";
const UNIT_ID = "3c0000000000000000000001";
const PRIYA = "5a0000000000000000000001";
const OLA = "5a0000000000000000000002";

function task(over: Partial<Task> = {}): Task {
  return {
    id: TASK_ID,
    organizationId: "o1",
    reference: "TSK-102",
    name: "Replace the guard rail",
    description: "Loading bay, east side",
    dueDate: "2027-04-15T12:00:00.000Z",
    priority: "Medium",
    teamPriority: false,
    assignees: [{ userId: PRIYA, acceptance: "Pending" }],
    status: "Pending",
    completedBy: null,
    completedOn: null,
    attachments: [],
    activity: [],
    createdBy: ME,
    createdOn: NOW,
    updatedBy: null,
    updatedOn: null,
    nextNudgeAt: null,
    deletedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...over,
  } as Task;
}

const record = { id: TASK_ID, reference: "TSK-102", title: "Replace the guard rail", updatedAt: NOW, href: `/tasks?task=${TASK_ID}` };

const DRAFTS: Record<string, AliceRegisterDraft> = {
  create: {
    kind: "create_task",
    module: "tasks",
    fields: {
      name: "Check the fire doors",
      description: "All three floors",
      dueDate: "2027-05-20",
      priority: "High",
      teamPriority: false,
      assigneeIds: [OLA],
      source: { moduleType: "risks", moduleId: RISK_ID },
    },
    labels: { [OLA]: "Ola Nowak" },
    changes: [
      { field: "name", label: "Task", before: null, after: "Check the fire doors" },
      { field: "dueDate", label: "Due", before: null, after: "Thu 20 May 2027" },
    ],
    warnings: ["It is linked to RK-001 and appears under its Linked tasks."],
  },
  team: {
    kind: "create_task",
    module: "tasks",
    fields: { name: "Toolbox talk", description: "Manual handling", dueDate: "2027-05-21", priority: "Low", teamPriority: true, businessUnitId: UNIT_ID },
    labels: { [UNIT_ID]: "Warehouse" },
    changes: [{ field: "businessUnitId", label: "Team", before: null, after: "Warehouse" }],
    warnings: [],
  },
  update: {
    kind: "update_task",
    module: "tasks",
    record,
    fields: { name: "Replace the east guard rail", priority: "High" },
    labels: {},
    changes: [{ field: "name", label: "Name", before: "Replace the guard rail", after: "Replace the east guard rail" }],
    warnings: [],
  },
  complete: {
    kind: "complete_task",
    module: "tasks",
    record,
    fields: {},
    labels: {},
    changes: [],
    warnings: ["Completing locks the task and notifies its creator."],
  },
  nudge: {
    kind: "nudge_task",
    module: "tasks",
    record,
    fields: {},
    labels: {},
    changes: [],
    warnings: ["Priya Shah has not accepted it yet."],
  },
};

const asProposal = (draft: AliceRegisterDraft): AiChatProposal => ({
  action: "register_draft",
  payload: draft as unknown as Record<string, unknown>,
});

function Where() {
  const loc = useLocation();
  return <div data-testid="where">{`${loc.pathname}${loc.search}`}</div>;
}

function wrap(children: ReactNode, initial = "/dashboard") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } });
  return render(
    <ThemeProvider>
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[initial]}>
          {children}
          <Where />
          <ConfirmHost />
        </MemoryRouter>
      </QueryClientProvider>
    </ThemeProvider>
  );
}

const openDraft = (draft: AliceRegisterDraft) => useAliceDraftStore.getState().open(registerDraftKey(draft), draft);
const savedRef = (draft: AliceRegisterDraft) => useAliceDraftStore.getState().saved[registerDraftKey(draft)]?.reference;
const page = <T,>(items: T[]) => ({ items, page: 1, pageSize: 100, total: items.length, totalPages: 1 });

/** Spies on every task write; none may run before the user presses the button. */
function writes() {
  return {
    create: vi.spyOn(tasksApi, "createTask").mockResolvedValue(task({ id: "7a0000000000000000000099", reference: "TSK-199", name: "Check the fire doors" })),
    update: vi.spyOn(tasksApi, "updateTask").mockResolvedValue(task({ name: "Replace the east guard rail" })),
    complete: vi.spyOn(tasksApi, "completeTask").mockResolvedValue(task({ status: "Complete" })),
    nudge: vi.spyOn(tasksApi, "nudgeTask").mockResolvedValue(task({ nextNudgeAt: new Date(Date.now() + 86_400_000).toISOString() })),
    remove: vi.spyOn(tasksApi, "deleteTask").mockResolvedValue({ message: "ok" }),
    accept: vi.spyOn(tasksApi, "acceptTask").mockResolvedValue(task()),
    decline: vi.spyOn(tasksApi, "declineTask").mockResolvedValue(task()),
  };
}

function renderTasks(path: string) {
  vi.spyOn(fuApi, "listFunctionalUnits").mockResolvedValue(page([{ id: UNIT_ID, name: "Warehouse" }]) as never);
  const people = [
    { user: { id: PRIYA, name: "Priya Shah", email: "priya@example.com" }, membership: null },
    { user: { id: OLA, name: "Ola Nowak", email: "ola@example.com" }, membership: null },
  ];
  vi.spyOn(usersApi, "listUsers").mockResolvedValue(page(people) as never);
  vi.spyOn(usersApi, "getUser").mockImplementation(async (id: string) => (people.find((p) => p.user.id === id) ?? people[0]) as never);
  vi.spyOn(tasksApi, "listTasks").mockResolvedValue(page([task()]) as never);
  vi.spyOn(tasksApi, "getTask").mockImplementation(async (id: string) => task({ id }));
  return wrap(
    <Routes>
      <Route path="/tasks" element={<TasksListPage />} />
      <Route path="*" element={null} />
    </Routes>,
    path
  );
}

describe("ALICE task draft cards", () => {
  const cases: Array<[keyof typeof DRAFTS, RegExp, string, string, string]> = [
    ["create", /Create this task\?/, "Open task form", "/tasks?create=1", "Nothing is created until you press Create task."],
    ["update", /Change TSK-102\?/, "Open in form", `/tasks?task=${TASK_ID}&edit=1`, "Nothing is saved until you check the form and save it."],
    ["complete", /Complete TSK-102\?/, "Open to complete", `/tasks?task=${TASK_ID}&complete=1`, "Nothing changes until you press Complete and confirm."],
    ["nudge", /Nudge the assignees of TSK-102\?/, "Open to nudge", `/tasks?task=${TASK_ID}&nudge=1`, "Nothing is sent until you press Nudge."],
  ];

  it.each(cases)("%s: title, button, footer and route; nothing is written", async (name, title, button, route, footer) => {
    const w = writes();
    const user = userEvent.setup();
    wrap(<AliceProposalCard proposal={asProposal(DRAFTS[name]!)} onConfirm={() => undefined} onDismiss={() => undefined} />);
    expect(screen.getByText(title)).toBeInTheDocument();
    expect(screen.getByText(footer)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: button }));
    expect(screen.getByTestId("where")).toHaveTextContent(route);
    expect(useAliceDraftStore.getState().active?.draft.kind).toBe(DRAFTS[name]!.kind);
    for (const spy of Object.values(w)) expect(spy).not.toHaveBeenCalled();
  });

  it("shows what was saved once the page saves it", () => {
    const d = DRAFTS.nudge!;
    useAliceDraftStore.getState().markSaved(registerDraftKey(d), { reference: "TSK-102", href: `/tasks?task=${TASK_ID}` });
    wrap(<AliceProposalCard proposal={asProposal(d)} onConfirm={() => undefined} onDismiss={() => undefined} />);
    const line = screen.getByText(/Nudged/).closest("p")!;
    expect(within(line).getByRole("link", { name: "TSK-102" })).toHaveAttribute("href", `/tasks?task=${TASK_ID}`);
    expect(screen.queryByRole("button", { name: "Open to nudge" })).toBeNull();
  });
});

describe("Tasks page with an ALICE draft", () => {
  it("create: the sheet opens prefilled (due date, priority, assignees, source); only Create task saves", async () => {
    const w = writes();
    const user = userEvent.setup();
    openDraft(DRAFTS.create!);
    renderTasks("/tasks?create=1");
    expect(await screen.findByText("ALICE filled in this task from what you told her")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Check the fire doors")).toBeInTheDocument();
    expect(screen.getByDisplayValue("All three floors")).toBeInTheDocument();
    expect(screen.getByDisplayValue("2027-05-20")).toBeInTheDocument();
    expect(screen.getByLabelText("Priority")).toHaveValue("High");
    await waitFor(() => expect(screen.getByRole("checkbox", { name: /Ola Nowak/ })).toBeChecked());
    expect(screen.getByRole("checkbox", { name: /Priya Shah/ })).not.toBeChecked();
    const save = screen.getAllByRole("button", { name: "Create task" }).find((b) => b.getAttribute("type") === "submit")!;
    expect(save.className).toMatch(/ring-primary/);
    expect(w.create).not.toHaveBeenCalled();
    await user.click(save);
    await waitFor(() =>
      expect(w.create).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "Check the fire doors",
          description: "All three floors",
          priority: "High",
          assigneeIds: [OLA],
          source: { moduleType: "risks", moduleId: RISK_ID },
        })
      )
    );
    expect(w.create.mock.calls[0]![0].dueDate?.slice(0, 10)).toBe("2027-05-20");
    await waitFor(() => expect(savedRef(DRAFTS.create!)).toBe("TSK-199"));
  });

  it("create a team task: the team box is ticked and the unit chosen", async () => {
    const w = writes();
    const user = userEvent.setup();
    openDraft(DRAFTS.team!);
    renderTasks("/tasks?create=1");
    expect(await screen.findByText("ALICE filled in this task from what you told her")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: /Assign to a functional unit/ })).toBeChecked();
    await waitFor(() => expect(screen.getByLabelText(/Functional unit/)).toHaveValue(UNIT_ID));
    const save = screen.getAllByRole("button", { name: "Create task" }).find((b) => b.getAttribute("type") === "submit")!;
    await user.click(save);
    await waitFor(() =>
      expect(w.create).toHaveBeenCalledWith(expect.objectContaining({ teamPriority: true, businessUnitId: UNIT_ID, priority: "Low" }))
    );
  });

  it("edit: ?edit=1 opens the edit form with ALICE's changes on the task; the flag is dropped; only Save saves", async () => {
    const w = writes();
    const user = userEvent.setup();
    openDraft(DRAFTS.update!);
    renderTasks(`/tasks?task=${TASK_ID}&edit=1`);
    expect(await screen.findByText("ALICE suggested these changes")).toBeInTheDocument();
    expect(await screen.findByDisplayValue("Replace the east guard rail")).toBeInTheDocument();
    // Fields ALICE did not change keep the task's own values.
    expect(screen.getByDisplayValue("Loading bay, east side")).toBeInTheDocument();
    expect(screen.getByLabelText("Priority")).toHaveValue("High");
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent(`/tasks?task=${TASK_ID}`));
    expect(screen.getByTestId("where").textContent).not.toMatch(/edit=1/);
    const save = screen.getByRole("button", { name: "Save" });
    expect(save.className).toMatch(/ring-primary/);
    expect(w.update).not.toHaveBeenCalled();
    await user.click(save);
    await waitFor(() =>
      expect(w.update).toHaveBeenCalledWith(TASK_ID, expect.objectContaining({ name: "Replace the east guard rail", priority: "High", assigneeIds: [PRIYA] }))
    );
    await waitFor(() => expect(savedRef(DRAFTS.update!)).toBe("TSK-102"));
  });

  it("complete: the task opens with Complete ringed; it completes only after Complete and the confirm", async () => {
    const w = writes();
    const user = userEvent.setup();
    openDraft(DRAFTS.complete!);
    renderTasks(`/tasks?task=${TASK_ID}&complete=1`);
    expect(await screen.findByText("ALICE suggests marking this task complete")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId("where").textContent).not.toMatch(/complete=1/));
    const complete = screen.getByRole("button", { name: "Complete" });
    expect(complete.className).toMatch(/ring-primary/);
    expect(screen.getByRole("button", { name: "Nudge" }).className).not.toMatch(/ring-primary/);
    await user.click(complete);
    expect(w.complete).not.toHaveBeenCalled();
    await user.click(await screen.findByRole("button", { name: "Mark complete" }));
    await waitFor(() => expect(w.complete.mock.calls[0]?.[0]).toBe(TASK_ID));
    await waitFor(() => expect(savedRef(DRAFTS.complete!)).toBe("TSK-102"));
    expect(w.update).not.toHaveBeenCalled();
  });

  it("nudge: the task opens with Nudge ringed; only pressing it nudges", async () => {
    const w = writes();
    const user = userEvent.setup();
    openDraft(DRAFTS.nudge!);
    renderTasks(`/tasks?task=${TASK_ID}&nudge=1`);
    expect(await screen.findByText("ALICE suggests nudging the assignees")).toBeInTheDocument();
    const nudge = screen.getByRole("button", { name: "Nudge" });
    expect(nudge.className).toMatch(/ring-primary/);
    expect(w.nudge).not.toHaveBeenCalled();
    await user.click(nudge);
    await waitFor(() => expect(w.nudge.mock.calls[0]?.[0]).toBe(TASK_ID));
    await waitFor(() => expect(savedRef(DRAFTS.nudge!)).toBe("TSK-102"));
  });

  it("a draft for another task does not show on this one", async () => {
    writes();
    openDraft(DRAFTS.nudge!);
    renderTasks(`/tasks?task=${OTHER_TASK_ID}`);
    expect(await screen.findByRole("button", { name: "Nudge" })).toBeInTheDocument();
    expect(screen.queryByText("ALICE suggests nudging the assignees")).toBeNull();
    expect(screen.getByRole("button", { name: "Nudge" }).className).not.toMatch(/ring-primary/);
  });

  it("without ALICE the create sheet is blank", async () => {
    writes();
    renderTasks("/tasks?create=1");
    expect(await screen.findByLabelText(/Task name/)).toHaveValue("");
    expect(screen.queryByTestId("alice-draft-notice")).toBeNull();
  });
});
