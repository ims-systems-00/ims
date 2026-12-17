/**
 * ALICE × Training UI: each draft card opens the training hub's own form,
 * tab, cell or dialog, prefilled. ALICE never saves, sends or verifies; the
 * user presses the hub's button, and the card then shows what was saved.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useLocation } from "react-router-dom";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { ThemeProvider } from "@/shared/theme";
import { ConfirmHost } from "@/shared/components/confirm-host";
import { AliceProposalCard } from "@/modules/ai/components/alice-proposal-card";
import { registerDraftKey, useAliceDraftStore } from "@/modules/ai/store/use-alice-draft-store";
import type { AiChatProposal, AliceRegisterDraft } from "@/modules/ai/types-chat";
import * as trainingApi from "@/modules/training/api/training";
import * as usersApi from "@/modules/users/api/users";
import { TrainingPersonSheet } from "@/modules/training/components/training-person-sheet";
import { TrainingSessionSheet } from "@/modules/training/components/training-session-sheet";
import { TrainingMatrixPanel } from "@/modules/training/components/training-matrix-panel";
import { TrainingPeoplePanel } from "@/modules/training/components/training-people-panel";
import { TrainingCourseSheet } from "@/modules/training/components/training-course-sheet";
import { TrainingRoleSheet } from "@/modules/training/components/training-role-sheet";
import { TrainingSettingsPanel } from "@/modules/training/components/training-settings-panel";
import type {
  MatrixPersonRow,
  TrainingCompetency,
  TrainingMatrix,
  TrainingPerson,
  TrainingRole,
  TrainingSession,
  TrainingSettings,
} from "@/modules/training/types";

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
  // A modal left open by a failed step must not block the next test.
  document.body.style.pointerEvents = "";
  useAliceDraftStore.setState({ active: null, saved: {} });
  vi.restoreAllMocks();
});

const NOW = new Date().toISOString();
const P1 = "7b0000000000000000000001";
const P2 = "7b0000000000000000000002";
const S1 = "7c0000000000000000000001";
const C_FIRE = "7d0000000000000000000001";
const C_MH = "7d0000000000000000000002";
const R1 = "7e0000000000000000000001";

function comp(id: string, name: string, over: Partial<TrainingCompetency> = {}): TrainingCompetency {
  return {
    id,
    organizationId: "o1",
    key: name.toLowerCase().replace(/\W+/g, "_"),
    name,
    months: 12,
    evidence: "Attendance record",
    basis: "",
    covers: [],
    quiz: [],
    description: "",
    provider: "",
    archived: false,
    custom: true,
    createdAt: NOW,
    updatedAt: NOW,
    ...over,
  };
}
const COMPS = [comp(C_FIRE, "Fire warden"), comp(C_MH, "Manual handling")];

function person(over: Partial<TrainingPerson> = {}): TrainingPerson {
  return {
    id: P1,
    organizationId: "o1",
    name: "Tom Reid",
    roles: [],
    site: "Leeds",
    manager: "",
    start: "2025-01-06",
    email: "tom@rk.example",
    status: "Active",
    end: "",
    extra: [],
    exempt: [],
    external: false,
    company: "",
    userId: null,
    hist: [],
    createdAt: NOW,
    updatedAt: NOW,
    ...over,
  };
}
const PEOPLE = [person(), person({ id: P2, name: "Sam Patel", email: "" })];

function session(over: Partial<TrainingSession> = {}): TrainingSession {
  return {
    id: S1,
    organizationId: "o1",
    cid: C_FIRE,
    date: "2027-01-12",
    time: "09:00",
    duration: 120,
    location: "Leeds",
    trainer: "",
    provider: "In house",
    cost: 0,
    note: "",
    attendees: [P1, P2],
    materials: [],
    outputs: [],
    invites: [],
    rsvp: {},
    status: "Planned",
    cancelReason: "",
    completedBy: null,
    completedAt: null,
    createdBy: "u",
    createdOn: NOW,
    createdAt: NOW,
    updatedAt: NOW,
    ...over,
  };
}

const role: TrainingRole = {
  id: R1,
  organizationId: "o1",
  key: "warehouse",
  name: "Warehouse operative",
  mandatory: [C_MH],
  desirable: [],
  description: "",
  createdAt: NOW,
  updatedAt: NOW,
};

const settings: TrainingSettings = {
  id: "s1",
  organizationId: "o1",
  orgName: "RK Fabrication",
  leadDays: 30,
  inductionDays: 30,
  siteLabel: "Site",
  sites: ["Leeds", "York"],
  providers: ["In house"],
  allowSelfUpload: true,
  requireVerification: false,
  selfTokenDays: 14,
  reminderDays: [7, 1],
  inviteSubject: "Training: {course}",
  inviteBody: "Hello",
  organiserEmail: "",
  log: [],
  updatedBy: null,
  updatedOn: null,
  createdAt: NOW,
  updatedAt: NOW,
};

/** Reads every list the forms need; nothing that writes. */
function stubReads() {
  vi.spyOn(trainingApi, "listCompetencies").mockResolvedValue(COMPS);
  vi.spyOn(trainingApi, "listRoles").mockResolvedValue([role]);
  vi.spyOn(trainingApi, "listPeople").mockResolvedValue(PEOPLE);
  vi.spyOn(trainingApi, "getTrainingSettings").mockResolvedValue(settings);
  vi.spyOn(trainingApi, "getTrainingGaps").mockResolvedValue([]);
  vi.spyOn(trainingApi, "listRecords").mockResolvedValue([]);
  vi.spyOn(trainingApi, "getPerson").mockResolvedValue(person());
  vi.spyOn(trainingApi, "getSession").mockResolvedValue(session());
  vi.spyOn(usersApi, "listUsers").mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 100 } as never);
}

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

const renderCard = (draft: AliceRegisterDraft) =>
  wrap(<AliceProposalCard proposal={asProposal(draft)} onConfirm={() => undefined} onDismiss={() => undefined} />);
const openDraft = (draft: AliceRegisterDraft) => useAliceDraftStore.getState().open(registerDraftKey(draft), draft);
const savedRef = (draft: AliceRegisterDraft) => useAliceDraftStore.getState().saved[registerDraftKey(draft)]?.reference;

const rec = (id: string, title: string, href = "/training") => ({ id, reference: null, title, updatedAt: NOW, href });
const base = { module: "training" as const, labels: {}, changes: [], warnings: [] };

const recordDraft: AliceRegisterDraft = {
  ...base,
  kind: "training_record",
  record: rec(P1, "Tom Reid"),
  fields: { personId: P1, cid: C_FIRE, date: "2026-12-10", result: "Pass", provider: "Leeds Fire Safety", ref: "FW-221" },
  labels: { [C_FIRE]: "Fire warden" },
};
const leaverDraft: AliceRegisterDraft = { ...base, kind: "training_leaver", record: rec(P1, "Tom Reid"), fields: { date: "2026-12-31" } };
const completeDraft: AliceRegisterDraft = {
  ...base,
  kind: "complete_training_session",
  record: rec(S1, "Fire warden, 12 Jan 2027"),
  fields: { outcomes: { [P1]: { result: "Pass" }, [P2]: { result: "Absent" } } },
};
const inviteDraft: AliceRegisterDraft = {
  ...base,
  kind: "training_invite",
  record: rec(S1, "Fire warden, 12 Jan 2027"),
  fields: { personIds: [P1] },
  labels: { [P1]: "Tom Reid" },
  warnings: ["Pressing Send invitations emails each person. ALICE does not send it."],
};
const exemptDraft: AliceRegisterDraft = {
  ...base,
  kind: "training_exemption",
  record: rec(P1, "Tom Reid"),
  fields: { action: "exempt", cid: C_MH, reason: "Office based, never lifts" },
  labels: { [C_MH]: "Manual handling" },
};

describe("ALICE training draft cards", () => {
  it("each kind names the action and opens the hub in the right place, saving nothing", async () => {
    const user = userEvent.setup();
    const writes = [
      vi.spyOn(trainingApi, "createRecord"),
      vi.spyOn(trainingApi, "createPerson"),
      vi.spyOn(trainingApi, "markLeaver"),
      vi.spyOn(trainingApi, "setExemption"),
      vi.spyOn(trainingApi, "createSession"),
      vi.spyOn(trainingApi, "completeSession"),
      vi.spyOn(trainingApi, "inviteSession"),
      vi.spyOn(trainingApi, "verifyRecord"),
    ];
    const cases: Array<[AliceRegisterDraft, string, RegExp, string]> = [
      [recordDraft, "Record Fire warden for Tom Reid?", /open to record/i, `/training?view=people&person=${P1}&record=${C_FIRE}`],
      [
        { ...base, kind: "add_training_person", fields: { name: "Asha Khan", site: "York" } },
        "Add this person to the training matrix?",
        /open in form/i,
        "/training?view=people&create=1",
      ],
      [
        { ...base, kind: "update_training_person", record: rec(P1, "Tom Reid"), fields: { site: "York" } },
        "Change Tom Reid?",
        /open in form/i,
        `/training?view=people&person=${P1}&edit=1`,
      ],
      [
        { ...base, kind: "external_attendee", fields: { name: "Jo Bell", email: "jo@acme.example", company: "Acme" } },
        "Add this external attendee?",
        /open in form/i,
        "/training?view=people&external=1",
      ],
      [leaverDraft, "Mark Tom Reid as a leaver?", /open to mark leaver/i, `/training?view=people&person=${P1}`],
      [exemptDraft, "Make Manual handling not applicable?", /open to mark n\/a/i, `/training?view=matrix&cell=${P1}:${C_MH}`],
      [
        { ...exemptDraft, fields: { action: "apply_again", cid: C_MH } },
        "Make Manual handling apply again?",
        /open to restore/i,
        `/training?view=matrix&cell=${P1}:${C_MH}`,
      ],
      [
        { ...base, kind: "book_training_session", fields: { cid: C_FIRE, date: "2027-01-12", attendees: [P1, P2] }, labels: { [C_FIRE]: "Fire warden" } },
        "Book Fire warden?",
        /open to book/i,
        `/training?view=sessions&createSession=1&cid=${C_FIRE}&attendees=${P1},${P2}`,
      ],
      [
        { ...base, kind: "update_training_session", record: rec(S1, "Fire warden, 12 Jan 2027"), fields: { location: "York" } },
        "Change the Fire warden, 12 Jan 2027 session?",
        /open in form/i,
        `/training?view=sessions&session=${S1}&edit=1`,
      ],
      [
        { ...base, kind: "cancel_training_session", record: rec(S1, "Fire warden, 12 Jan 2027"), fields: { reason: "Trainer ill" } },
        "Cancel the Fire warden, 12 Jan 2027 session?",
        /open to cancel/i,
        `/training?view=sessions&session=${S1}`,
      ],
      [completeDraft, "Complete the Fire warden, 12 Jan 2027 session?", /open to complete/i, `/training?view=sessions&session=${S1}`],
      [inviteDraft, "Invite 1 person to Fire warden, 12 Jan 2027?", /open to send/i, `/training?view=sessions&session=${S1}`],
      [
        { ...base, kind: "create_training_course", fields: { name: "Ladder safety", months: 36 } },
        "Add this course?",
        /open in form/i,
        "/training?view=courses&createCourse=1",
      ],
      [
        { ...base, kind: "update_training_course", record: rec(C_FIRE, "Fire warden"), fields: { months: 24 } },
        "Change Fire warden?",
        /open in form/i,
        `/training?view=courses&course=${C_FIRE}&edit=1`,
      ],
      [
        { ...base, kind: "update_training_role", record: rec(R1, "Warehouse operative"), fields: { mandatory: [C_MH, C_FIRE] } },
        "Change the courses on Warehouse operative?",
        /open in form/i,
        `/training?view=roles&role=${R1}&edit=1`,
      ],
      [{ ...base, kind: "training_settings", fields: { leadDays: 60 } }, "Change the training settings?", /open settings/i, "/training?view=settings"],
    ];
    for (const [draft, title, button, to] of cases) {
      renderCard(draft);
      expect(screen.getByText(title)).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: button }));
      expect(screen.getByTestId("where").textContent).toBe(to);
      expect(useAliceDraftStore.getState().active?.key).toBe(registerDraftKey(draft));
      cleanup();
    }
    for (const spy of writes) expect(spy).not.toHaveBeenCalled();
   }, 30_000);

  it("the invite card names who is invited and says nothing is sent from the chat", () => {
    renderCard(inviteDraft);
    expect(screen.getByText("Tom Reid")).toBeInTheDocument();
    expect(screen.getByText("Nothing is sent until you press Send invitations.")).toBeInTheDocument();
  });
});

const personSheet = (mode: "create" | "view" | "edit", recordCid?: string) => (
  <TrainingPersonSheet
    open
    mode={mode}
    personId={mode === "create" ? null : P1}
    recordCid={recordCid ?? null}
    onOpenChange={() => undefined}
    onModeChange={() => undefined}
    canCreate
  />
);

describe("person sheet prefilled by ALICE", () => {
  it("add: name, site, roles and extra courses; saving sends them and marks the card", async () => {
    stubReads();
    const create = vi.spyOn(trainingApi, "createPerson").mockResolvedValue(person({ id: "new1", name: "Asha Khan", site: "York" }));
    const draft: AliceRegisterDraft = {
      ...base,
      kind: "add_training_person",
      fields: { name: "Asha Khan", site: "York", email: "asha@rk.example", roles: [R1], extra: [C_FIRE] },
    };
    openDraft(draft);
    const user = userEvent.setup();
    wrap(personSheet("create"));
    expect(await screen.findByText("ALICE filled in this person")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Asha Khan")).toBeInTheDocument();
    expect(screen.getByDisplayValue("asha@rk.example")).toBeInTheDocument();
    await waitFor(() => expect((screen.getByRole("checkbox", { name: "Fire warden" }) as HTMLInputElement).checked).toBe(true));
    expect(create).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: /^add person$/i }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create.mock.calls[0]![0]).toMatchObject({ name: "Asha Khan", site: "York", roles: [R1], extra: [C_FIRE] });
    await waitFor(() => expect(savedRef(draft)).toBe("Asha Khan"));
  });

  it("record: the result filled in on Records; the button is ringed and nothing is saved", async () => {
    stubReads();
    const create = vi.spyOn(trainingApi, "createRecord");
    const verify = vi.spyOn(trainingApi, "verifyRecord");
    openDraft(recordDraft);
    wrap(personSheet("view", C_FIRE));
    expect(await screen.findByText("ALICE filled in this result")).toBeInTheDocument();
    expect(screen.getByText(/Nothing is saved until you press Save record/)).toBeInTheDocument();
    expect(screen.getByDisplayValue("2026-12-10")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Leeds Fire Safety")).toBeInTheDocument();
    expect(screen.getByDisplayValue("FW-221")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /save record/i }).className).toMatch(/ring-2/);
    expect(create).not.toHaveBeenCalled();
    expect(verify).not.toHaveBeenCalled();
  });

  it("leaver: the drafted last day in the confirm and the save", async () => {
    stubReads();
    const leaver = vi.spyOn(trainingApi, "markLeaver").mockResolvedValue(person({ status: "Leaver", end: "2026-12-31" }));
    openDraft(leaverDraft);
    const user = userEvent.setup();
    wrap(personSheet("view"));
    expect(await screen.findByText("ALICE suggests marking this person as a leaver")).toBeInTheDocument();
    const button = screen.getByRole("button", { name: /mark leaver/i });
    expect(button.className).toMatch(/ring-2/);
    await user.click(button);
    const dialog = await screen.findByRole("dialog", { name: /mark this person as a leaver/i });
    expect(within(dialog).getByText(/Dec 31, 2026|31 Dec 2026/)).toBeInTheDocument();
    expect(leaver).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: /^mark as leaver$/i }));
    await waitFor(() => expect(leaver).toHaveBeenCalledWith(P1, { date: "2026-12-31" }));
    await waitFor(() => expect(savedRef(leaverDraft)).toBe("Tom Reid"));
  });

  it("a leaver with no last day can have the drafted one recorded", async () => {
    stubReads();
    vi.spyOn(trainingApi, "getPerson").mockResolvedValue(person({ status: "Leaver", end: "" }));
    openDraft(leaverDraft);
    wrap(personSheet("view"));
    expect(await screen.findByRole("button", { name: /record last day/i })).toBeInTheDocument();
  });
});

const sessionSheet = (mode: "create" | "view" | "edit") => (
  <TrainingSessionSheet
    open
    mode={mode}
    sessionId={mode === "create" ? null : S1}
    onOpenChange={() => undefined}
    onModeChange={() => undefined}
    canCreate
  />
);

describe("session sheet prefilled by ALICE", () => {
  it("book: course, date, place and attendees; saving books it and marks the card", async () => {
    stubReads();
    const create = vi.spyOn(trainingApi, "createSession").mockResolvedValue(session());
    const draft: AliceRegisterDraft = {
      ...base,
      kind: "book_training_session",
      fields: { cid: C_FIRE, date: "2027-01-12", time: "10:00", location: "Leeds yard", attendees: [P2] },
    };
    openDraft(draft);
    const user = userEvent.setup();
    wrap(sessionSheet("create"));
    expect(await screen.findByText("ALICE filled in this session")).toBeInTheDocument();
    expect(screen.getByDisplayValue("2027-01-12")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Leeds yard")).toBeInTheDocument();
    await waitFor(() => expect((screen.getByRole("checkbox", { name: /Sam Patel/ }) as HTMLInputElement).checked).toBe(true));
    expect((screen.getByRole("checkbox", { name: /Tom Reid/ }) as HTMLInputElement).checked).toBe(false);
    expect(create).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: /^plan session$/i }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create.mock.calls[0]![0]).toMatchObject({ cid: C_FIRE, date: "2027-01-12", time: "10:00", location: "Leeds yard", attendees: [P2] });
    await waitFor(() => expect(savedRef(draft)).toBeTruthy());
  });

  it("complete: opens on Actions with each attendee's result; completing sends them", async () => {
    stubReads();
    const complete = vi.spyOn(trainingApi, "completeSession").mockResolvedValue({ records: [{}] });
    openDraft(completeDraft);
    const user = userEvent.setup();
    wrap(sessionSheet("view"));
    expect(await screen.findByText("ALICE filled in each attendee's result")).toBeInTheDocument();
    expect((await screen.findByRole("combobox", { name: "Result for Tom Reid" }) as HTMLSelectElement).value).toBe("Pass");
    expect((screen.getByRole("combobox", { name: "Result for Sam Patel" }) as HTMLSelectElement).value).toBe("Absent");
    const button = screen.getByRole("button", { name: /^complete session$/i });
    expect(button.className).toMatch(/ring-2/);
    await user.click(button);
    const dialog = await screen.findByRole("dialog", { name: /complete this session/i });
    expect(complete).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: /^complete session$/i }));
    await waitFor(() => expect(complete).toHaveBeenCalledTimes(1));
    expect(complete.mock.calls[0]![1]).toMatchObject({ [P1]: { result: "Pass" }, [P2]: { result: "Absent" } });
    await waitFor(() => expect(savedRef(completeDraft)).toMatch(/^1 result for Fire warden/));
  });

  it("invite: only the people ALICE picked are ticked; Send invites them", async () => {
    stubReads();
    const invite = vi.spyOn(trainingApi, "inviteSession").mockResolvedValue({ results: [{ status: "sent" }] });
    openDraft(inviteDraft);
    const user = userEvent.setup();
    wrap(sessionSheet("view"));
    expect(await screen.findByText("ALICE selected who to invite")).toBeInTheDocument();
    expect((await screen.findByRole("checkbox", { name: "Tom Reid" }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole("checkbox", { name: "Sam Patel" }) as HTMLInputElement).checked).toBe(false);
    expect(invite).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: /send invitations/i }));
    await waitFor(() => expect(invite).toHaveBeenCalledWith(S1, [P1]));
    await waitFor(() => expect(savedRef(inviteDraft)).toBe("Tom Reid"));
  });

  it("cancel: the drafted reason, and nothing changes until the user cancels", async () => {
    stubReads();
    const cancel = vi.spyOn(trainingApi, "cancelSession");
    openDraft({ ...base, kind: "cancel_training_session", record: rec(S1, "Fire warden"), fields: { reason: "Trainer ill" } });
    wrap(sessionSheet("view"));
    expect(await screen.findByText("ALICE suggests cancelling this session")).toBeInTheDocument();
    expect(await screen.findByDisplayValue("Trainer ill")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /cancel session/i }).className).toMatch(/ring-2/);
    expect(cancel).not.toHaveBeenCalled();
  });
});

function matrix(): TrainingMatrix {
  const p = person();
  const row: MatrixPersonRow = {
    person: p,
    summary: { total: 1, ok: 0, soon: 0, over: 0, none: 1, grace: 0, compliant: false },
    cells: [{ req: { cid: C_MH, level: "mandatory", exempt: null, comp: COMPS[1]! }, st: "none", rec: null, next: null, days: null }],
  };
  return { competencies: [COMPS[1]!], roles: [role], people: [row] };
}

describe("matrix, people, courses, roles and settings", () => {
  it("exemption: the cell link opens the dialog with only the N/A reason, prefilled", async () => {
    vi.spyOn(trainingApi, "getTrainingMatrix").mockResolvedValue(matrix());
    const exempt = vi.spyOn(trainingApi, "setExemption").mockResolvedValue(person());
    const create = vi.spyOn(trainingApi, "createRecord");
    openDraft(exemptDraft);
    const user = userEvent.setup();
    wrap(<TrainingMatrixPanel onOpenPerson={() => undefined} canEdit />, `/training?view=matrix&cell=${P1}:${C_MH}`);
    // The cell editor is the matrix's own overlay (not a role="dialog").
    const reason = await screen.findByDisplayValue("Office based, never lifts");
    const dialog = reason.closest(".rounded-xl") as HTMLElement;
    expect(within(dialog).getByText("ALICE suggests making this course not applicable")).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: /record result/i })).toBeNull();
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe("/training?view=matrix"));
    const button = within(dialog).getByRole("button", { name: /mark n\/a/i });
    expect(button.className).toMatch(/ring-2/);
    expect(exempt).not.toHaveBeenCalled();
    await user.click(button);
    await waitFor(() => expect(exempt).toHaveBeenCalledWith(P1, { cid: C_MH, reason: "Office based, never lifts" }));
    expect(create).not.toHaveBeenCalled();
    await waitFor(() => expect(savedRef(exemptDraft)).toBe("Manual handling for Tom Reid"));
  });

  it("external: ?external=1 opens Add external attendee with ALICE's values", async () => {
    stubReads();
    const add = vi.spyOn(trainingApi, "addExternalPerson").mockResolvedValue(person({ id: "x1", name: "Jo Bell", external: true }));
    const draft: AliceRegisterDraft = { ...base, kind: "external_attendee", fields: { name: "Jo Bell", email: "jo@acme.example", company: "Acme" } };
    openDraft(draft);
    const user = userEvent.setup();
    wrap(<TrainingPeoplePanel onOpenPerson={() => undefined} onCreate={() => undefined} canCreate />, "/training?view=people&external=1");
    expect(await screen.findByText("ALICE filled in this external attendee")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Jo Bell")).toBeInTheDocument();
    expect(screen.getByDisplayValue("jo@acme.example")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Acme")).toBeInTheDocument();
    expect(add).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: /^add$/i }));
    await waitFor(() => expect(add).toHaveBeenCalledWith({ name: "Jo Bell", email: "jo@acme.example", company: "Acme" }));
    await waitFor(() => expect(savedRef(draft)).toBe("Jo Bell"));
  });

  it("course: ALICE's course in the create form", async () => {
    stubReads();
    const create = vi.spyOn(trainingApi, "createCompetency");
    openDraft({ ...base, kind: "create_training_course", fields: { name: "Ladder safety", months: 36, evidence: "Certificate", provider: "Acme Access" } });
    wrap(<TrainingCourseSheet open mode="create" onOpenChange={() => undefined} onModeChange={() => undefined} canEdit />);
    expect(await screen.findByText("ALICE filled in this course")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Ladder safety")).toBeInTheDocument();
    expect(screen.getByDisplayValue("36")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Acme Access")).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
  });

  it("role: ALICE's mandatory courses ticked over the saved ones", async () => {
    stubReads();
    const update = vi.spyOn(trainingApi, "updateRole");
    openDraft({ ...base, kind: "update_training_role", record: rec(R1, "Warehouse operative"), fields: { mandatory: [C_MH, C_FIRE] } });
    wrap(<TrainingRoleSheet open mode="edit" roleId={R1} onOpenChange={() => undefined} onModeChange={() => undefined} canEdit />);
    expect(await screen.findByText("ALICE suggests changing the courses on this role")).toBeInTheDocument();
    // Mandatory first (Fire warden, Manual handling), then Desirable.
    const ticks = () => (screen.getAllByRole("checkbox") as HTMLInputElement[]).map((c) => c.checked);
    await waitFor(() => expect(ticks()).toEqual([true, true, false, false]));
    expect(update).not.toHaveBeenCalled();
  });

  it("settings: ALICE's values over the saved ones; saving marks the card", async () => {
    stubReads();
    const save = vi.spyOn(trainingApi, "updateTrainingSettings").mockResolvedValue({ ...settings, leadDays: 60 });
    const draft: AliceRegisterDraft = { ...base, kind: "training_settings", fields: { leadDays: 60 } };
    openDraft(draft);
    const user = userEvent.setup();
    wrap(<TrainingSettingsPanel canEdit />);
    expect(await screen.findByText("ALICE suggests changing the training settings")).toBeInTheDocument();
    expect(screen.getByDisplayValue("60")).toBeInTheDocument();
    expect(save).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: /save settings/i }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(save.mock.calls[0]![0]).toMatchObject({ leadDays: 60, inductionDays: 30 });
    await waitFor(() => expect(savedRef(draft)).toBeTruthy());
  });
});
