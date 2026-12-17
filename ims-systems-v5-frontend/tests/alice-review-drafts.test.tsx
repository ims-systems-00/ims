/**
 * ALICE × Management reviews and KPIs UI: each draft card opens the page's own
 * form, prefilled. ALICE never saves; the user presses Schedule review, Save,
 * Save inputs, Create task, Add KPI or Update, and the card then shows what
 * was saved.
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
import { ManagementReviewsListPage } from "@/modules/management-reviews";
import * as reviewApi from "@/modules/management-reviews/api/management-reviews";
import type { ManagementReview } from "@/modules/management-reviews/types";
import { KpiObjectivesPage } from "@/modules/kpi-objectives";
import * as kpiApi from "@/modules/kpi-objectives/api/kpi-objectives";
import type { KpiObjective } from "@/modules/kpi-objectives/types";
import * as tasksApi from "@/modules/tasks/api/tasks";
import type { Task } from "@/modules/tasks/types";
import * as usersApi from "@/modules/users/api/users";
import * as fuApi from "@/modules/functional-units/api/functional-units";
import * as liveApi from "@/modules/live-compliance/api/live-compliance";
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
const REVIEW_ID = "1c0000000000000000000003";
const OBJECTIVE_ID = "1e0000000000000000000001";
const PRIYA = "5a0000000000000000000001";
const OLA = "5a0000000000000000000002";

const INPUT_LABELS: Array<[string, string]> = [
  ["previous_actions", "Status of actions from previous management reviews"],
  ["context_changes", "Changes in external and internal issues"],
  ["customer_satisfaction", "Customer satisfaction and feedback from interested parties"],
  ["objectives", "Extent to which quality objectives have been met"],
  ["process_performance", "Process performance and conformity of products and services"],
  ["nonconformities", "Nonconformities and corrective actions"],
  ["monitoring_results", "Monitoring and measurement results"],
  ["audit_results", "Audit results"],
  ["supplier_performance", "Performance of external providers"],
];

function review(over: Partial<ManagementReview> = {}): ManagementReview {
  return {
    id: REVIEW_ID,
    organizationId: "o1",
    reference: "MR-NF-0003",
    title: "Q1 management review",
    date: "2027-03-01T00:00:00.000Z",
    time: "10:00",
    interval: "Yearly",
    privacy: "Organisational",
    attendees: [PRIYA],
    agenda: [],
    minutes: [],
    inputs: INPUT_LABELS.map(([key, label], i) => ({
      key,
      label,
      ready: i < 3,
      ...(key === "audit_results" ? { note: "Internal audit pack v2" } : {}),
    })),
    completed: { status: false, by: null, on: null },
    createdBy: ME,
    createdOn: NOW,
    updatedBy: null,
    updatedOn: null,
    deletedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    displayStatus: "Scheduled",
    ...over,
  };
}

function kpi(over: Partial<KpiObjective> = {}): KpiObjective {
  return {
    id: OBJECTIVE_ID,
    organizationId: "o1",
    reference: "KPI-NF-001",
    value: "Reduce scrap on the machining line to below 2%",
    privacy: "Organisational",
    targetValue: 100,
    currentValue: 40,
    progressPercentage: 40,
    unit: "units",
    createdBy: ME,
    createdOn: NOW,
    updatedBy: null,
    updatedOn: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...over,
  };
}

const reviewRecord = { id: REVIEW_ID, reference: "MR-NF-0003", title: "Q1 management review", updatedAt: NOW, href: `/management-reviews?review=${REVIEW_ID}` };
const objectiveRecord = { id: OBJECTIVE_ID, reference: "KPI-NF-001", title: "Reduce scrap on the machining line to below 2%", updatedAt: NOW, href: `/kpi-objectives?objective=${OBJECTIVE_ID}` };

const DRAFTS: Record<string, AliceRegisterDraft> = {
  schedule: {
    kind: "create_management_review",
    module: "management_reviews",
    fields: { title: "2027 management review", date: "2027-03-01", interval: "Yearly", privacy: "Organisational", time: "09:30", attendees: [PRIYA, OLA] },
    labels: { [PRIYA]: "Priya Shah", [OLA]: "Ola Nowak" },
    changes: [
      { field: "title", label: "Title", before: null, after: "2027 management review" },
      { field: "date", label: "Date", before: null, after: "Mon 1 Mar 2027" },
    ],
    warnings: ["This schedules one review on Mon 1 Mar 2027."],
  },
  update: {
    kind: "update_management_review",
    module: "management_reviews",
    record: reviewRecord,
    fields: { title: "Q1 management review (board)", date: "2027-03-08", attendees: [PRIYA, OLA] },
    labels: { [OLA]: "Ola Nowak" },
    changes: [{ field: "title", label: "Title", before: "Q1 management review", after: "Q1 management review (board)" }],
    warnings: ["Its calendar entry is updated when the change is saved."],
  },
  inputs: {
    kind: "management_review_inputs",
    module: "management_reviews",
    record: reviewRecord,
    fields: {
      inputs: [
        { key: "objectives", ready: true, note: "KPI sheet for Q4" },
        { key: "audit_results", ready: true, note: "Internal audit pack v2" },
      ],
    },
    labels: {},
    changes: [
      { field: "inputs.objectives", label: "Extent to which quality objectives have been met", before: "Not ready", after: "Ready · note: KPI sheet for Q4" },
      { field: "inputs.audit_results", label: "Audit results", before: "Not ready", after: "Ready" },
    ],
    warnings: ['MR-NF-0003 will show "5 of 9 ready" (now "3 of 9 ready").'],
  },
  action: {
    kind: "review_action_task",
    module: "management_reviews",
    record: reviewRecord,
    fields: { name: "Refresh the supplier scorecard", dueDate: "2027-04-15", priority: "High", teamPriority: false, assigneeIds: [OLA], source: { moduleType: "managementreviews", moduleId: REVIEW_ID } },
    labels: { [OLA]: "Ola Nowak" },
    changes: [
      { field: "name", label: "New task", before: null, after: "Refresh the supplier scorecard" },
      { field: "dueDate", label: "Due", before: null, after: "Thu 15 Apr 2027" },
    ],
    warnings: ["It is linked to MR-NF-0003 and appears under its Linked tasks."],
    tasks: [{ name: "Refresh the supplier scorecard", dueDate: "2027-04-15", assigneeId: OLA, assigneeName: "Ola Nowak", sourceId: REVIEW_ID, sourceRef: "MR-NF-0003" }],
  },
  addObjective: {
    kind: "create_kpi_objective",
    module: "kpi_objectives",
    fields: { value: "Close every customer complaint within 10 working days", privacy: "Organisational" },
    labels: {},
    changes: [{ field: "value", label: "KPI/Objective", before: null, after: "Close every customer complaint within 10 working days" }],
    warnings: ["It is saved as a statement: the KPIs & objectives page records no due date, owner or status for it."],
  },
  wording: {
    kind: "update_kpi_objective",
    module: "kpi_objectives",
    record: objectiveRecord,
    fields: { value: "Reduce scrap on the machining line to below 1.5%" },
    labels: {},
    changes: [{ field: "value", label: "KPI/Objective", before: "Reduce scrap on the machining line to below 2%", after: "Reduce scrap on the machining line to below 1.5%" }],
    warnings: [],
  },
  measures: {
    kind: "kpi_objective_measures",
    module: "kpi_objectives",
    record: objectiveRecord,
    fields: { currentValue: 60 },
    labels: {},
    changes: [{ field: "measure", label: "Current of target", before: "40 of 100 units", after: "60 of 100 units" }],
    warnings: ["These are the figures the user gave. ALICE has not checked them against any record."],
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

function task(over: Partial<Task> = {}): Task {
  return {
    id: "1d0000000000000000000099",
    reference: "TSK-960",
    name: "Refresh the supplier scorecard",
    dueDate: "2027-04-15T12:00:00.000Z",
    priority: "High",
    teamPriority: false,
    status: "Pending",
    assignees: [],
    attachments: [],
    createdBy: ME,
    ...over,
  } as unknown as Task;
}

/** Spies on every review, task and KPI write; none may run before the user presses save. */
function writes() {
  return {
    createReview: vi.spyOn(reviewApi, "createManagementReview").mockResolvedValue({ items: [review({ id: "1c0000000000000000000010", reference: "MR-NF-0010", title: "2027 management review" })] } as never),
    updateReview: vi.spyOn(reviewApi, "updateManagementReview").mockImplementation(async (_id, body) =>
      review({
        ...(body.title ? { title: body.title } : {}),
        ...(body.inputs
          ? { inputs: review().inputs.map((i) => ({ ...i, ...(body.inputs!.find((b) => b.key === i.key) ?? {}) })) as ManagementReview["inputs"] }
          : {}),
      })
    ),
    completeReview: vi.spyOn(reviewApi, "completeManagementReview").mockResolvedValue(review()),
    deleteReview: vi.spyOn(reviewApi, "deleteManagementReview").mockResolvedValue({} as never),
    agenda: vi.spyOn(reviewApi, "addReviewAgenda").mockResolvedValue(review()),
    minutes: vi.spyOn(reviewApi, "addReviewMinutes").mockResolvedValue(review()),
    removeAttendee: vi.spyOn(reviewApi, "removeReviewAttendee").mockResolvedValue(review()),
    createTask: vi.spyOn(tasksApi, "createTask").mockResolvedValue(task()),
    createKpi: vi.spyOn(kpiApi, "createKpiObjective").mockResolvedValue(kpi({ id: "1e0000000000000000000009", reference: "KPI-NF-006", value: "Close every customer complaint within 10 working days", targetValue: 0, currentValue: 0, unit: "" })),
    updateKpi: vi.spyOn(kpiApi, "updateKpiObjective").mockResolvedValue(kpi({ currentValue: 60 })),
    deleteKpi: vi.spyOn(kpiApi, "deleteKpiObjective").mockResolvedValue(kpi()),
  };
}

function common() {
  vi.spyOn(liveApi, "getModuleHealth").mockResolvedValue({ module: "reviews", name: "Reviews", percentage: 0, worst: "not", clauses: [] } as never);
  vi.spyOn(fuApi, "listFunctionalUnits").mockResolvedValue(page([]) as never);
  const people = [
    { user: { id: PRIYA, name: "Priya Shah", email: "priya@example.com" }, membership: null },
    { user: { id: OLA, name: "Ola Nowak", email: "ola@example.com" }, membership: null },
  ];
  vi.spyOn(usersApi, "listUsers").mockResolvedValue(page(people) as never);
  vi.spyOn(usersApi, "getUser").mockImplementation(async (id: string) => (people.find((p) => p.user.id === id) ?? people[0]) as never);
  vi.spyOn(tasksApi, "listTasks").mockResolvedValue(page([]) as never);
}

function renderReviews(path: string) {
  common();
  vi.spyOn(reviewApi, "listManagementReviews").mockResolvedValue(page([review()]) as never);
  vi.spyOn(reviewApi, "getManagementReviewStats").mockResolvedValue({ total: 1, scheduled: 1, completed: 0, upcoming: 1, overdue: 0, needsDate: 0 });
  vi.spyOn(reviewApi, "getManagementReview").mockResolvedValue(review());
  return wrap(
    <Routes>
      <Route path="/management-reviews" element={<ManagementReviewsListPage />} />
      <Route path="*" element={null} />
    </Routes>,
    path
  );
}

function renderKpis(path: string, items: KpiObjective[] = [kpi()]) {
  common();
  vi.spyOn(kpiApi, "listKpiObjectives").mockResolvedValue({ ...page(items), pageSize: 200 });
  return wrap(
    <Routes>
      <Route path="/kpi-objectives" element={<KpiObjectivesPage />} />
      <Route path="*" element={null} />
    </Routes>,
    path
  );
}

describe("ALICE management review and KPI draft cards", () => {
  const cases: Array<[keyof typeof DRAFTS, RegExp, string, string, string]> = [
    ["schedule", /Schedule this management review\?/, "Open to schedule", "/management-reviews?create=1", "Nothing is saved until you check the form and save it."],
    ["update", /Change MR-NF-0003\?/, "Open in form", `/management-reviews?review=${REVIEW_ID}&edit=1`, "Nothing is saved until you check the form and save it."],
    ["inputs", /Update the inputs on MR-NF-0003\?/, "Open checklist", `/management-reviews?review=${REVIEW_ID}&inputs=1`, "Nothing is saved until you press Save inputs."],
    ["action", /Add an action from MR-NF-0003\?/, "Open task form", `/management-reviews?review=${REVIEW_ID}&action=1`, "Nothing is created until you press Create task."],
    ["addObjective", /Add this objective\?/, "Open in form", "/kpi-objectives?add=1", "Nothing is saved until you check the form and save it."],
    ["wording", /Change the wording of KPI-NF-001\?/, "Open in form", `/kpi-objectives?objective=${OBJECTIVE_ID}&edit=1`, "Nothing is saved until you check the form and save it."],
    ["measures", /Set the target and current on KPI-NF-001\?/, "Open to set", `/kpi-objectives?objective=${OBJECTIVE_ID}&edit=1`, "Nothing is saved until you check the form and save it."],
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
    const d = DRAFTS.action!;
    useAliceDraftStore.getState().markSaved(registerDraftKey(d), { reference: "TSK-960", href: "/tasks?task=t1" });
    wrap(<AliceProposalCard proposal={asProposal(d)} onConfirm={() => undefined} onDismiss={() => undefined} />);
    const line = screen.getByText(/Created/).closest("p")!;
    expect(within(line).getByRole("link", { name: "TSK-960" })).toHaveAttribute("href", "/tasks?task=t1");
    expect(screen.queryByRole("button", { name: "Open task form" })).toBeNull();
  });
});

describe("Management reviews page with an ALICE draft", () => {
  it("schedule: the create form opens prefilled with the notice; only Schedule review saves", async () => {
    const w = writes();
    const user = userEvent.setup();
    openDraft(DRAFTS.schedule!);
    renderReviews("/management-reviews?create=1");
    expect(await screen.findByText("ALICE filled in this review from what you told her")).toBeInTheDocument();
    expect(screen.getByText(/Add the agenda yourself/)).toBeInTheDocument();
    expect(screen.getByDisplayValue("2027 management review")).toBeInTheDocument();
    expect(screen.getByDisplayValue("2027-03-01")).toBeInTheDocument();
    expect(screen.getByDisplayValue("09:30")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("checkbox", { name: /Ola Nowak/ })).toBeChecked());
    expect(screen.getByRole("checkbox", { name: /Priya Shah/ })).toBeChecked();
    // The page header has its own "Schedule review"; the sheet's is the form's submit.
    const save = screen.getAllByRole("button", { name: "Schedule review" }).find((b) => b.getAttribute("type") === "submit")!;
    expect(save.className).toMatch(/ring-primary/);
    expect(w.createReview).not.toHaveBeenCalled();
    await user.click(save);
    await waitFor(() =>
      expect(w.createReview).toHaveBeenCalledWith(
        expect.objectContaining({ title: "2027 management review", interval: "Yearly", privacy: "Organisational", time: "09:30", attendees: [PRIYA, OLA] })
      )
    );
    await waitFor(() => expect(savedRef(DRAFTS.schedule!)).toBe("MR-NF-0010"));
  });

  it("edit: ?edit=1 opens the edit form with ALICE's changes on the review; only Save saves", async () => {
    const w = writes();
    const user = userEvent.setup();
    openDraft(DRAFTS.update!);
    renderReviews(`/management-reviews?review=${REVIEW_ID}&edit=1`);
    expect(await screen.findByText("ALICE suggested these changes")).toBeInTheDocument();
    expect(await screen.findByDisplayValue("Q1 management review (board)")).toBeInTheDocument();
    expect(screen.getByDisplayValue("2027-03-08")).toBeInTheDocument();
    // The one-shot flag is dropped; the review stays open.
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent(`/management-reviews?review=${REVIEW_ID}`));
    expect(screen.getByTestId("where").textContent).not.toMatch(/edit=1/);
    expect(w.updateReview).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(w.updateReview).toHaveBeenCalledWith(REVIEW_ID, expect.objectContaining({ title: "Q1 management review (board)", attendees: [PRIYA, OLA] }))
    );
    await waitFor(() => expect(savedRef(DRAFTS.update!)).toBe("MR-NF-0003"));
  });

  it("inputs: the drafted ticks show as pending (3 → 5 of 9); only Save inputs sends them, with their notes", async () => {
    const w = writes();
    const user = userEvent.setup();
    openDraft(DRAFTS.inputs!);
    renderReviews(`/management-reviews?review=${REVIEW_ID}&inputs=1`);
    expect(await screen.findByText("ALICE ticked the inputs you named")).toBeInTheDocument();
    expect(screen.getByText(/ALICE has not checked the material/)).toBeInTheDocument();
    expect(screen.getByTestId("review-inputs-count")).toHaveTextContent("3→5 of 9 ready");
    expect(screen.getByRole("checkbox", { name: /Audit results/ })).toBeChecked();
    expect(screen.getByText("KPI sheet for Q4")).toBeInTheDocument();
    expect(document.querySelectorAll('[data-pending="true"]')).toHaveLength(2);
    expect(w.updateReview).not.toHaveBeenCalled();
    const save = screen.getByRole("button", { name: "Save inputs" });
    expect(save.className).toMatch(/ring-primary/);
    await user.click(save);
    await waitFor(() =>
      expect(w.updateReview).toHaveBeenCalledWith(REVIEW_ID, {
        inputs: [
          { key: "objectives", ready: true, note: "KPI sheet for Q4" },
          { key: "audit_results", ready: true, note: "Internal audit pack v2" },
        ],
      })
    );
    await waitFor(() => expect(savedRef(DRAFTS.inputs!)).toBe("MR-NF-0003"));
  });

  it("inputs without ALICE: a tick saves at once and keeps the input's note (it used to clear it)", async () => {
    const w = writes();
    const user = userEvent.setup();
    renderReviews(`/management-reviews?review=${REVIEW_ID}`);
    await user.click(await screen.findByRole("checkbox", { name: /Audit results/ }));
    await waitFor(() =>
      expect(w.updateReview).toHaveBeenCalledWith(REVIEW_ID, { inputs: [{ key: "audit_results", ready: true, note: "Internal audit pack v2" }] })
    );
    expect(screen.queryByRole("button", { name: "Save inputs" })).toBeNull();
  });

  it("follow-up action: the task form opens prefilled and linked to the review; only Create task saves", async () => {
    const w = writes();
    const user = userEvent.setup();
    openDraft(DRAFTS.action!);
    renderReviews(`/management-reviews?review=${REVIEW_ID}&action=1`);
    expect(await screen.findByText("ALICE filled in this action from what you told her")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Refresh the supplier scorecard")).toBeInTheDocument();
    expect(screen.getByDisplayValue("2027-04-15")).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByRole("checkbox", { name: /Ola Nowak/ }).some((c) => (c as HTMLInputElement).checked)).toBe(true));
    expect(screen.getByText(/Write the description yourself: the task form needs one/)).toBeInTheDocument();
    expect(w.createTask).not.toHaveBeenCalled();
    // ALICE does not invent a description; the user writes it.
    await user.type(screen.getByLabelText(/^Description/), "Agreed at MR-NF-0003");
    const create = screen.getByRole("button", { name: "Create task" });
    expect(create.className).toMatch(/ring-primary/);
    await user.click(create);
    await waitFor(() =>
      expect(w.createTask).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "Refresh the supplier scorecard",
          description: "Agreed at MR-NF-0003",
          priority: "High",
          assigneeIds: [OLA],
          source: { moduleType: "managementreviews", moduleId: REVIEW_ID },
        })
      )
    );
    await waitFor(() => expect(savedRef(DRAFTS.action!)).toBe("TSK-960"));
    expect(w.updateReview).not.toHaveBeenCalled();
  });
});

describe("KPIs & objectives page with an ALICE draft", () => {
  it("shows target and current as the page's own figures, never a percentage", async () => {
    writes();
    renderKpis("/kpi-objectives");
    expect(await screen.findByTestId("kpi-measure")).toHaveTextContent("Current 40 of 100 units");
    expect(screen.getByTestId("kpi-measure").textContent).not.toMatch(/%/);
  });

  it("add: ?add=1 opens Add KPI prefilled; only Add KPI saves", async () => {
    const w = writes();
    const user = userEvent.setup();
    openDraft(DRAFTS.addObjective!);
    renderKpis("/kpi-objectives?add=1");
    expect(await screen.findByText("ALICE filled in this objective from what you told her")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Close every customer complaint within 10 working days")).toBeInTheDocument();
    expect(screen.getByLabelText(/^privacy/i)).toHaveValue("Organisational");
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe("/kpi-objectives"));
    expect(w.createKpi).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: /^add kpi$/i }));
    await waitFor(() =>
      expect(w.createKpi).toHaveBeenCalledWith({ value: "Close every customer complaint within 10 working days", privacy: "Organisational", businessUnitId: null })
    );
    await waitFor(() => expect(savedRef(DRAFTS.addObjective!)).toBe("KPI-NF-006"));
  });

  it("measures: the linked card is ringed and opens in edit with the user's figure; Update sends only what changed", async () => {
    const w = writes();
    const user = userEvent.setup();
    openDraft(DRAFTS.measures!);
    renderKpis(`/kpi-objectives?objective=${OBJECTIVE_ID}&edit=1`);
    const form = await screen.findByRole("form", { name: "Edit KPI-NF-001" });
    expect(document.querySelector(`[data-objective-id="${OBJECTIVE_ID}"]`)).toHaveAttribute("data-highlighted", "true");
    expect(within(form).getByText("ALICE filled in the figures you gave her")).toBeInTheDocument();
    expect(within(form).getByLabelText("Target")).toHaveValue(100);
    expect(within(form).getByLabelText("Current")).toHaveValue(60);
    expect(within(form).getByLabelText("Unit")).toHaveValue("units");
    // `objective` stays (it is the link); `edit` is dropped.
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent(`/kpi-objectives?objective=${OBJECTIVE_ID}`));
    expect(screen.getByTestId("where").textContent).not.toMatch(/edit=1/);
    expect(w.updateKpi).not.toHaveBeenCalled();
    await user.click(within(form).getByRole("button", { name: "Update" }));
    await waitFor(() => expect(w.updateKpi).toHaveBeenCalledWith(OBJECTIVE_ID, { currentValue: 60 }));
    await waitFor(() => expect(savedRef(DRAFTS.measures!)).toBe("KPI-NF-001"));
  });

  it("wording: Update sends the new statement only; a current above the target is refused before saving", async () => {
    const w = writes();
    const user = userEvent.setup();
    openDraft(DRAFTS.wording!);
    renderKpis(`/kpi-objectives?objective=${OBJECTIVE_ID}&edit=1`);
    const form = await screen.findByRole("form", { name: "Edit KPI-NF-001" });
    expect(within(form).getByDisplayValue("Reduce scrap on the machining line to below 1.5%")).toBeInTheDocument();
    const current = within(form).getByLabelText("Current");
    await user.clear(current);
    await user.type(current, "120");
    await user.click(within(form).getByRole("button", { name: "Update" }));
    expect(await within(form).findByText("Current can't be more than the target")).toBeInTheDocument();
    expect(w.updateKpi).not.toHaveBeenCalled();
    await user.clear(current);
    await user.type(current, "40");
    await user.click(within(form).getByRole("button", { name: "Update" }));
    await waitFor(() => expect(w.updateKpi).toHaveBeenCalledWith(OBJECTIVE_ID, { value: "Reduce scrap on the machining line to below 1.5%" }));
  });

  it("a draft for someone else's objective opens nothing: only the creator can edit", async () => {
    const w = writes();
    openDraft(DRAFTS.measures!);
    renderKpis(`/kpi-objectives?objective=${OBJECTIVE_ID}`, [kpi({ createdBy: "5a00000000000000000000ff" })]);
    expect(await screen.findByText("Reduce scrap on the machining line to below 2%")).toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Edit KPI-NF-001" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit KPI-NF-001" })).toBeNull();
    expect(w.updateKpi).not.toHaveBeenCalled();
  });
});
