/**
 * ALICE × Legal register UI: each draft card opens the legal register page's
 * own form, prefilled. ALICE never saves; the user presses Save duty, Save
 * changes, Link or Save interval, and the card then shows what was saved.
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
import { LegalRegisterPage } from "@/modules/legal-register";
import * as legalApi from "@/modules/legal-register/api/legal-register";
import type { LegalDuty, LegalRegister } from "@/modules/legal-register";
import * as liveApi from "@/modules/live-compliance/api/live-compliance";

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
const LOLER = "7a00000000000000001b0002";
const WASTE = "7a00000000000000001b0005";

function duty(over: Partial<LegalDuty>): LegalDuty {
  return {
    id: LOLER,
    name: "Thorough examination of lifting equipment",
    legislation: "Lifting Operations and Lifting Equipment Regulations 1998 (LOLER)",
    reference: "reg 9",
    appliesTo: "Overhead cranes and forklifts",
    evidence: [],
    lastCheckedOn: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...over,
  };
}

const register: LegalRegister = {
  settings: { lastReviewedOn: "2025-10-17T00:00:00.000Z", lastReviewedBy: "u1", reviewIntervalMonths: 12 },
  nextReviewDue: "2026-10-17T00:00:00.000Z",
  duties: [
    duty({}),
    duty({
      id: WASTE,
      name: "Waste duty of care and transfer notes",
      legislation: "Environmental Protection Act 1990",
      reference: "s34",
      appliesTo: undefined,
      evidence: [{ id: "e1", label: "Waste transfer notes 2026", addedBy: "u1", addedAt: NOW }],
    }),
  ],
};

const record = (id: string, title: string) => ({ id, reference: "", title, updatedAt: NOW, href: `/compliance/legal-register?duty=${id}` });

const DRAFTS: Record<string, AliceRegisterDraft> = {
  create: {
    kind: "create_legal_duty",
    module: "legal_register",
    fields: { name: "Work at height on roofs", legislation: "Work at Height Regulations 2005", reference: "reg 6", appliesTo: "Roof access" },
    labels: {},
    changes: [
      { field: "name", label: "Duty", before: null, after: "Work at height on roofs" },
      { field: "legislation", label: "Legislation", before: null, after: "Work at Height Regulations 2005" },
    ],
    warnings: ["ALICE did not check whether this law applies to you or what it requires."],
  },
  update: {
    kind: "update_legal_duty",
    module: "legal_register",
    record: record(LOLER, "Thorough examination of lifting equipment"),
    fields: { reference: "reg 9(1)", appliesTo: null },
    labels: {},
    changes: [
      { field: "reference", label: "Regulation / article", before: "reg 9", after: "reg 9(1)" },
      { field: "appliesTo", label: "Applies to", before: "Overhead cranes and forklifts", after: "(cleared)" },
    ],
    warnings: [],
  },
  evidence: {
    kind: "legal_evidence",
    module: "legal_register",
    record: record(LOLER, "Thorough examination of lifting equipment"),
    fields: { label: "Crane thorough examination report", url: "https://intranet.example/crane-te" },
    labels: {},
    changes: [{ field: "evidence", label: "Evidence", before: "Missing", after: "Crane thorough examination report" }],
    warnings: ["ALICE has not opened the link."],
  },
  interval: {
    kind: "legal_review_interval",
    module: "legal_register",
    fields: { reviewIntervalMonths: 18 },
    labels: {},
    changes: [{ field: "reviewIntervalMonths", label: "Review every", before: "12 months", after: "18 months" }],
    warnings: ["This applies to the whole organisation's legal register."],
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

/** Spies on every legal register write; none may run before the user presses save. */
function writes() {
  return {
    create: vi.spyOn(legalApi, "createLegalDuty").mockResolvedValue(duty({ id: "new1", name: "Work at height on roofs" })),
    update: vi.spyOn(legalApi, "updateLegalDuty").mockResolvedValue(duty({ reference: "reg 9(1)", appliesTo: undefined })),
    evidence: vi.spyOn(legalApi, "addLegalEvidence").mockResolvedValue(duty({})),
    settings: vi.spyOn(legalApi, "updateLegalRegisterSettings").mockResolvedValue(register),
    review: vi.spyOn(legalApi, "markLegalRegisterReviewed").mockResolvedValue(register),
    remove: vi.spyOn(legalApi, "removeLegalDuty").mockResolvedValue({ id: LOLER }),
    removeEvidence: vi.spyOn(legalApi, "removeLegalEvidence").mockResolvedValue(duty({})),
    common: vi.spyOn(legalApi, "addCommonLegalDuties").mockResolvedValue({ added: 0 }),
  };
}

function renderPage(path: string) {
  vi.spyOn(liveApi, "getModuleHealth").mockResolvedValue({ module: "compliance", name: "Compliance", percentage: 0, worst: "not", clauses: [] });
  vi.spyOn(legalApi, "getLegalRegister").mockResolvedValue(register);
  return wrap(
    <Routes>
      <Route path="/compliance/legal-register" element={<LegalRegisterPage />} />
      <Route path="*" element={null} />
    </Routes>,
    path
  );
}

describe("ALICE legal register draft cards", () => {
  const cases: Array<[keyof typeof DRAFTS, RegExp, string, string]> = [
    ["create", /Add this legal duty\?/, "Open in form", "/compliance/legal-register?create=1"],
    ["update", /Change this legal duty\?/, "Open in form", `/compliance/legal-register?duty=${LOLER}&edit=1`],
    ["evidence", /Link this evidence\?/, "Open to link", `/compliance/legal-register?duty=${LOLER}&evidence=1`],
    ["interval", /Change how often the legal register is reviewed\?/, "Open register", "/compliance/legal-register?interval=1"],
  ];

  it.each(cases)("%s: title, button and route; nothing is written", async (name, title, button, route) => {
    const w = writes();
    const user = userEvent.setup();
    wrap(<AliceProposalCard proposal={asProposal(DRAFTS[name]!)} onConfirm={() => undefined} onDismiss={() => undefined} />);
    expect(screen.getByText(title)).toBeInTheDocument();
    expect(screen.getByText("Nothing is saved until you check the form and save it.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: button }));
    expect(screen.getByTestId("where")).toHaveTextContent(route);
    expect(useAliceDraftStore.getState().active?.draft.kind).toBe(DRAFTS[name]!.kind);
    for (const spy of Object.values(w)) expect(spy).not.toHaveBeenCalled();
  });

  it("shows what was saved once the page saves it", () => {
    const d = DRAFTS.evidence!;
    useAliceDraftStore.getState().markSaved(registerDraftKey(d), { reference: d.record!.title, href: d.record!.href });
    wrap(<AliceProposalCard proposal={asProposal(d)} onConfirm={() => undefined} onDismiss={() => undefined} />);
    const line = screen.getByText(/Linked to/).closest("p")!;
    expect(within(line).getByRole("link", { name: "Thorough examination of lifting equipment" })).toHaveAttribute("href", `/compliance/legal-register?duty=${LOLER}`);
    expect(screen.queryByRole("button", { name: "Open to link" })).toBeNull();
  });
});

describe("Legal register page with an ALICE draft", () => {
  it("add a duty: the form opens prefilled with the notice; only Save duty saves", async () => {
    const w = writes();
    const user = userEvent.setup();
    openDraft(DRAFTS.create!);
    renderPage("/compliance/legal-register?create=1");
    const form = await screen.findByRole("form", { name: "Add legal duty" });
    expect(within(form).getByText("ALICE filled in this duty from what you told her")).toBeInTheDocument();
    expect(within(form).getByText(/Check the legislation and reference yourself/)).toBeInTheDocument();
    expect(within(form).getByDisplayValue("Work at height on roofs")).toBeInTheDocument();
    expect(within(form).getByDisplayValue("Work at Height Regulations 2005")).toBeInTheDocument();
    expect(within(form).getByDisplayValue("reg 6")).toBeInTheDocument();
    expect(within(form).getByDisplayValue("Roof access")).toBeInTheDocument();
    // The one-shot flag is dropped.
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent(/^\/compliance\/legal-register$/));
    expect(w.create).not.toHaveBeenCalled();
    await user.click(within(form).getByRole("button", { name: "Save duty" }));
    await waitFor(() =>
      expect(w.create).toHaveBeenCalledWith({ name: "Work at height on roofs", legislation: "Work at Height Regulations 2005", reference: "reg 6", appliesTo: "Roof access" })
    );
    await waitFor(() => expect(savedRef(DRAFTS.create!)).toBe("Work at height on roofs"));
  });

  it("edit a duty: the new edit form shows ALICE's changes on the duty; Save changes sends only them", async () => {
    const w = writes();
    const user = userEvent.setup();
    openDraft(DRAFTS.update!);
    renderPage(`/compliance/legal-register?duty=${LOLER}&edit=1`);
    const form = await screen.findByRole("form", { name: /Edit legal duty Thorough examination/ });
    expect(within(form).getByText("ALICE suggested these changes")).toBeInTheDocument();
    expect(within(form).getByDisplayValue("Thorough examination of lifting equipment")).toBeInTheDocument();
    expect(within(form).getByDisplayValue("reg 9(1)")).toBeInTheDocument();
    expect(within(form).queryByDisplayValue("Overhead cranes and forklifts")).toBeNull();
    await user.click(within(form).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(w.update).toHaveBeenCalledWith(LOLER, { reference: "reg 9(1)", appliesTo: null }));
    await waitFor(() => expect(savedRef(DRAFTS.update!)).toBeTruthy());
  });

  it("edit a duty without ALICE: the row's Edit button opens the same form", async () => {
    const w = writes();
    const user = userEvent.setup();
    renderPage("/compliance/legal-register");
    await user.click(await screen.findByRole("button", { name: "Edit duty Waste duty of care and transfer notes" }));
    const form = screen.getByRole("form", { name: /Edit legal duty Waste/ });
    expect(within(form).queryByTestId("alice-draft-notice")).toBeNull();
    const ref = within(form).getByDisplayValue("s34");
    await user.clear(ref);
    await user.type(ref, "s34(1)");
    await user.click(within(form).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(w.update).toHaveBeenCalledWith(WASTE, { reference: "s34(1)" }));
  });

  it("link evidence: the row's form has the description and link; only Link saves", async () => {
    const w = writes();
    const user = userEvent.setup();
    openDraft(DRAFTS.evidence!);
    renderPage(`/compliance/legal-register?duty=${LOLER}&evidence=1`);
    expect(await screen.findByText("ALICE filled in this evidence from what you told her")).toBeInTheDocument();
    expect(screen.getByText("Nothing is linked until you press Link.")).toBeInTheDocument();
    const row = screen.getByRole("row", { name: /Thorough examination/ });
    expect(within(row).getByRole("textbox", { name: "Evidence for Thorough examination of lifting equipment" })).toHaveValue("Crane thorough examination report");
    expect(within(row).getByRole("textbox", { name: "Link for Thorough examination of lifting equipment" })).toHaveValue("https://intranet.example/crane-te");
    expect(w.evidence).not.toHaveBeenCalled();
    await user.click(within(row).getByRole("button", { name: "Link" }));
    await waitFor(() =>
      expect(w.evidence).toHaveBeenCalledWith(LOLER, { label: "Crane thorough examination report", url: "https://intranet.example/crane-te" })
    );
    await waitFor(() => expect(savedRef(DRAFTS.evidence!)).toBe("Thorough examination of lifting equipment"));
  });

  it("review interval: 18 months is shown (not in the usual list) and saved only by Save interval", async () => {
    const w = writes();
    const user = userEvent.setup();
    openDraft(DRAFTS.interval!);
    renderPage("/compliance/legal-register?interval=1");
    expect(await screen.findByText("ALICE suggests changing how often the register is reviewed")).toBeInTheDocument();
    const select = screen.getByRole("combobox");
    await waitFor(() => expect(select).toHaveValue("18"));
    expect(w.settings).not.toHaveBeenCalled();
    // Choosing another value with the draft open does not save either.
    await user.selectOptions(select, "24");
    expect(w.settings).not.toHaveBeenCalled();
    await user.selectOptions(select, "18");
    await user.click(screen.getByRole("button", { name: "Save interval" }));
    await waitFor(() => expect(w.settings).toHaveBeenCalledWith({ reviewIntervalMonths: 18 }));
    await waitFor(() => expect(savedRef(DRAFTS.interval!)).toBe("Every 18 months"));
    expect(w.review).not.toHaveBeenCalled();
  });

  it("clearing the interval draft puts the saved value back", async () => {
    writes();
    const user = userEvent.setup();
    openDraft(DRAFTS.interval!);
    renderPage("/compliance/legal-register");
    const select = await screen.findByRole("combobox");
    await waitFor(() => expect(select).toHaveValue("18"));
    await user.click(screen.getByRole("button", { name: "Clear ALICE's suggestions" }));
    await waitFor(() => expect(select).toHaveValue("12"));
    expect(screen.queryByRole("button", { name: "Save interval" })).toBeNull();
  });
});
