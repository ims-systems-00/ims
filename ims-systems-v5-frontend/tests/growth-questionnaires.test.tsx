import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import * as api from "@/modules/tender/api/tender";
import { QuestionnairesPanel } from "@/modules/growth/components/questionnaires-panel";
import { progress } from "@/modules/growth/lib/questionnaire";
import type { TenderQuestion, TenderQuestionnaire } from "@/modules/tender/types";

const question = (p: Partial<TenderQuestion>): TenderQuestion => ({ id: "q1", ref: "C3", section: "", text: "Do you hold ISO 45001?", type: "text", wordLimit: null, answer: "", status: "needs-input", confidence: 0, sources: [], hist: [], ...p });
const LIVE = question({ answer: "Yes. ISO 45001.", status: "draft", live: { answer: "Yes. ISO 45001.", key: "k" }, sources: [{ kind: "certificate", id: "c1", label: "ISO 45001", score: 1, href: "/tender?view=evidence", asOf: "2026-12-01" }] });
const GAP = question({ id: "q2", ref: "E1", text: "Annual turnover?", gap: "Turnover is not in your records" });
const questionnaire = (questions: TenderQuestion[], p: Partial<TenderQuestionnaire> = {}) => ({ id: "tq1", kind: "questionnaire", buyer: "Halden", title: "Onboarding", status: "review", due: null, rev: 3, questions, requirements: [], documents: [], criteria: [], dates: {}, pricing: null, exports: [], hist: [], submissionEmail: "b@x.co", ...p }) as unknown as TenderQuestionnaire;
const preview = { rev: 7, to: "b@x.co", cc: "", subject: "Tender submission", body: "Dear Sir", attachments: ["Halden - Questionnaire.xlsx"], errors: [] as string[], canSend: true, sending: null, status: "ready" };
const approved = { ...LIVE, status: "approved" as const };

function show(q: TenderQuestionnaire, canEdit = true) {
  vi.spyOn(api, "listTenderQuestionnaires").mockResolvedValue([q, { ...q, id: "bid", kind: "tender", buyer: "A bid" }]);
  vi.spyOn(api, "getTenderQuestionnaire").mockResolvedValue(q);
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><QuestionnairesPanel canEdit={canEdit} /></MemoryRouter></QueryClientProvider>);
}
const click = async (name: string | RegExp) => fireEvent.click(await screen.findByRole("button", { name }));
beforeEach(() => { vi.spyOn(api, "listTenderCertificates").mockResolvedValue([{ id: "c1", name: "ISO 45001", fileId: "f" }, { id: "c2", name: "Private", fileId: "f2" }]); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("Questionnaires", () => {
  it("shows progress, source with date, and why a person is needed", async () => {
    show(questionnaire([LIVE, GAP]));
    expect(await screen.findByRole("img", { name: "1 of 2 filled" })).toBeInTheDocument();
    expect(screen.getByText("1 answer from your live records")).toBeInTheDocument();
    expect(screen.getByText("Turnover is not in your records")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "ISO 45001" })).toHaveAttribute("href", "/tender?view=evidence");
    expect(screen.getByText(/1 Dec 2026/)).toBeInTheDocument();
    expect(screen.queryByText("A bid")).toBeNull();
    expect(screen.getAllByRole("listitem")[0]).toHaveTextContent("turnover");
  });
  it("saves against the text the person saw", async () => {
    const save = vi.spyOn(api, "setTenderAnswer").mockResolvedValue(GAP);
    show(questionnaire([GAP]));
    await click(/^Answer/);
    fireEvent.change(screen.getByLabelText(/Answer to Annual/), { target: { value: "£24.6m" } });
    await click("Save");
    await waitFor(() => expect(save).toHaveBeenCalledWith("tq1", "q2", { answer: "£24.6m", baseAnswer: "" }));
  });
  it("keeps the typed text when a save fails", async () => {
    vi.spyOn(api, "setTenderAnswer").mockRejectedValue(new Error("409"));
    show(questionnaire([GAP]));
    await click(/^Answer/);
    fireEvent.change(screen.getByLabelText(/Answer to Annual/), { target: { value: "mine" } });
    await click("Save");
    await waitFor(() => expect(screen.getByRole("button", { name: "Save" })).toBeEnabled());
    expect(screen.getByDisplayValue("mine")).toBeInTheDocument();
  });
  it("approves only what was listed, and never sends from that step", async () => {
    const approve = vi.spyOn(api, "approveTenderAnswers").mockResolvedValue({ approved: 1, skipped: 0 });
    const submit = vi.spyOn(api, "submitTenderQuestionnaire").mockResolvedValue({});
    const prev = vi.spyOn(api, "previewTenderSubmission").mockResolvedValue(preview);
    show(questionnaire([LIVE, GAP]));
    await click("Approve and send");
    expect(await screen.findByText(/1 question still needs you/)).toBeInTheDocument();
    await click("Approve 1 answer");
    await waitFor(() => expect(approve).toHaveBeenCalledWith("tq1", { questionIds: ["q1"] }));
    expect(submit).not.toHaveBeenCalled();
    expect(prev).not.toHaveBeenCalled();
  });
  it("sends the reviewed version with the chosen certificates", async () => {
    const submit = vi.spyOn(api, "submitTenderQuestionnaire").mockResolvedValue({});
    const prev = vi.spyOn(api, "previewTenderSubmission").mockResolvedValue(preview);
    show(questionnaire([approved]));
    await click("Approve and send");
    expect(await screen.findByText("Halden - Questionnaire.xlsx")).toBeInTheDocument();
    expect(screen.getByLabelText("ISO 45001")).toBeChecked();
    expect(screen.getByLabelText("Private")).not.toBeChecked();
    fireEvent.click(screen.getByLabelText("Private"));
    await waitFor(() => expect(prev).toHaveBeenLastCalledWith("tq1", ["c1", "c2"]));
    const send = await screen.findByRole("button", { name: "Send to Halden" });
    await waitFor(() => expect(send).toBeEnabled());
    fireEvent.click(send);
    await waitFor(() => expect(submit).toHaveBeenCalledWith("tq1", { rev: 7, certificateIds: ["c1", "c2"] }));
  });
  it.each([
    ["errors", { errors: ["1 answer(s) no longer match your records"] }, /no longer match/],
    ["no approval right", { canSend: false }, /Only an approver/],
    ["a running send", { sending: { id: "s", by: "x", t: new Date().toISOString() } }, /being sent/],
  ])("cannot send with %s", async (_n, p, text) => {
    vi.spyOn(api, "previewTenderSubmission").mockResolvedValue({ ...preview, ...p });
    show(questionnaire([approved]));
    await click("Approve and send");
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send to Halden" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: /unlock/ })).toBeNull();
  });
  it("offers to unlock only an old unconfirmed send", async () => {
    const release = vi.spyOn(api, "releaseTenderSend").mockResolvedValue(questionnaire([]));
    vi.spyOn(api, "previewTenderSubmission").mockResolvedValue({ ...preview, sending: { id: "s", by: "x", t: "2020-01-01T00:00:00Z" } });
    show(questionnaire([approved]));
    await click("Approve and send");
    expect(await screen.findByText(/buyer may already have it/)).toBeInTheDocument();
    await click(/unlock/);
    await waitFor(() => expect(release).toHaveBeenCalledWith("tq1"));
  });
  it("is read-only after sending, and for people who cannot edit", async () => {
    show(questionnaire([approved], { status: "submitted", submitted: "2026-12-01" }));
    expect(await screen.findByText("Sent on 1 Dec 2026")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Edit|Approve and send/ })).toBeNull();
    cleanup();
    show(questionnaire([LIVE]), false);
    expect(await screen.findByText("Yes. ISO 45001.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Edit|Approve|Import|Fill/ })).toBeNull();
  });
  it("counts blank and needs-input answers as needing a person", () => {
    expect(progress({ questions: [LIVE, GAP, question({ status: "draft", answer: " " }), question({ status: "needs-input", answer: "guess" }), approved] })).toEqual({ total: 5, needs: 3, filled: 2, approved: 1, fromRecords: 2 });
  });
});
