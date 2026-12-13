import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createTestApp, type TestContext } from "./helpers/create-test-app";
import { createTenderEmailAdapter } from "../src/modules/tender/adapters";
import { createTenderModule } from "../src/modules/tender";
import { getTenderAnswerModel } from "../src/modules/tender/repositories/tender-answer.model";
import { getTenderCertificateModel } from "../src/modules/tender/repositories/tender-certificate.model";
import { getTenderQuestionnaireModel } from "../src/modules/tender/repositories/tender-questionnaire.model";
import { createTenderQuestionnaireRepository } from "../src/modules/tender/repositories/tender-questionnaire.repository";
import { getTenderSettingsModel } from "../src/modules/tender/repositories/tender-settings.model";
import type { LiveEvidence } from "../src/modules/tender/lib/live-facts";
import { DEV_STUB_ORGANIZATION_ID as ORG } from "../src/security";

const me = { subjectId: "u1", organizationId: ORG, email: "me@example.com" } as never;
const OTHER = { subjectId: "u2", organizationId: "000000000000000000000099", email: "x@example.com" } as never;
const evidence = (p: Partial<LiveEvidence> = {}): LiveEvidence => ({
  asOf: new Date().toISOString().slice(0, 10), companyNumber: "04871234", training: { ok: 9, total: 10 }, inspections: null, incidents: null, documents: null, ...p,
});
const ISO_Q = "Do you hold ISO 45001 certification?";
const PCT_Q = "What percentage of required training is up to date?";
const NARR_Q = "Describe your approach to managing subcontractors on site";

describe("Questionnaires from live records", () => {
  let ctx: TestContext;
  let live: LiveEvidence;
  let alice: { run: ReturnType<typeof vi.fn> };
  const send = vi.fn(async (_m: unknown) => undefined as void);
  const build = (p: object = {}) => createTenderModule({
    authorizer: { allow: async () => true }, email: { send: send as never }, alice: alice as never,
    liveEvidence: { load: async () => live }, ...p,
  }).service;
  let s: ReturnType<typeof build>;

  beforeAll(async () => { ctx = await createTestApp(); await getTenderQuestionnaireModel().init(); }, 60_000);
  afterAll(async () => { await ctx?.cleanup(); });
  beforeEach(async () => {
    for (const m of [getTenderQuestionnaireModel(), getTenderCertificateModel(), getTenderAnswerModel(), getTenderSettingsModel()]) await (m as ReturnType<typeof getTenderQuestionnaireModel>).deleteMany({});
    live = evidence(); alice = { run: vi.fn(async () => null) }; send.mockReset(); send.mockResolvedValue(undefined); s = build();
  });
  const make = async (...texts: string[]) => {
    const q = await s.createQuestionnaire(me, {
      parsed: { questions: texts.map((text, i) => ({ id: `q${i + 1}`, ref: `${i + 1}`, section: "", text, type: "text", wordLimit: null, answer: "", status: "blank", confidence: 0, sources: [], hist: [] })) },
      meta: { kind: "questionnaire", buyer: "Halden", title: "Onboarding", submissionEmail: "buyer@example.com" },
    });
    return q.id;
  };
  const get = (id: string) => s.getQuestionnaire(me, id);
  const iso = (p = {}) => s.upsertLibraryCertificate(me, { name: "ISO 45001", expires: "2099-01-01", ...p });
  const ready = async () => { const id = await make(PCT_Q); await s.approveAnswers(me, id, ["q1"]); return id; };

  describe("drafting", () => {
    it("never answers Yes for ISO 45001 from an expired ISO 9001", async () => {
      await iso({ name: "ISO 9001 certificate", standard: "ISO 9001", scope: "certification", expires: "2020-01-01" });
      const [q] = (await get(await make(ISO_Q))).questions;
      expect(q).toMatchObject({ answer: "", status: "needs-input", gap: "ISO 45001 is not in your certificates" });
    });
    it("prefers the live certificate to approved wording, and ALICE is not asked", async () => {
      await iso();
      await s.upsertLibraryAnswer(me, { question: ISO_Q, answer: "Yes, we hold ISO 45001 valid to March 2021 as certified.", approvedBy: "x", approvedAt: "2026-11-01", reviewBy: "2099-01-01" });
      const [q] = (await get(await make(ISO_Q))).questions;
      expect(q!.answer).toMatch(/^Yes\. ISO 45001.*2099/);
      expect(q!.sources[0]).toMatchObject({ kind: "certificate", href: "/tender?view=evidence" });
      expect(alice.run).not.toHaveBeenCalled();
    });
    it("holds back a Yes that rests only on a similar record", async () => {
      await s.upsertLibraryPolicy(me, { name: "Modern Slavery Policy", ref: "P1", version: "2", reviewed: "2026-01-01", summary: "modern slavery" });
      const id = (await s.createQuestionnaire(me, {
        parsed: { questions: [{ id: "q1", ref: "1", section: "", text: "Do you have a modern slavery policy?", type: "yesno", wordLimit: null, answer: "", status: "blank", confidence: 0, sources: [], hist: [] }] },
        meta: { kind: "questionnaire", buyer: "B" },
      })).id;
      const [q] = (await get(id)).questions;
      // The suggestion is kept for the person, but cannot pass by itself.
      expect(q!.answer).toMatch(/^Yes/);
      expect(q).toMatchObject({ status: "needs-input", gap: expect.stringMatching(/similar record/) });
      expect(await s.approveAnswers(me, id, ["q1"])).toMatchObject({ approved: 0 });
    });
    it("rejects figures ALICE invented", async () => {
      await s.upsertLibraryAnswer(me, { question: NARR_Q, answer: "Subcontractors are pre-qualified before work and monitored on site by our managers.", approvedBy: "x", approvedAt: "2026-11-01", reviewBy: "2099-01-01" });
      alice.run.mockResolvedValue({ answer: "We manage 47 subcontractors with zero accidents since 2011.", confidence: 0.97, gaps: [] });
      const [q] = (await get(await make(NARR_Q))).questions;
      expect(alice.run).toHaveBeenCalled();
      expect(q!.answer).not.toContain("47");
    });
    it("works with no evidence adapter and when the section is unreadable", async () => {
      s = build({ liveEvidence: undefined });
      expect((await get(await make(PCT_Q))).questions[0]!.live ?? null).toBeNull();
      live = evidence({ training: null }); s = build();
      expect((await get(await make(PCT_Q))).questions[0]).toMatchObject({ status: "needs-input", answer: "" });
    });
    it("asks for evidence with the user's own permissions", async () => {
      const seen: string[] = [];
      s = build({ authorizer: { allow: async (c: { resourceType: string }) => c.resourceType === "tender" }, liveEvidence: { load: async (_o: string, can: (r: string) => Promise<boolean>) => { if (await can("training")) seen.push("training"); return live; } } });
      await make(PCT_Q);
      expect(seen).toEqual([]);
    });
  });

  describe("approval", () => {
    it("bulk approval leaves drafts and unfinished answers alone", async () => {
      const id = await make(PCT_Q, NARR_Q, "Provide two client references");
      await s.setAnswer(me, id, "q2", { answer: "Pre-qualified and monitored on every site we run." });
      await s.setAnswer(me, id, "q3", { answer: "Names here [confirm with sales]" });
      expect(await s.approveAnswers(me, id, null)).toMatchObject({ approved: 1, skipped: 2 });
      expect((await get(id)).questions.map((q) => q.status)).toEqual(["draft", "approved", "edited"]);
      await expect(s.acceptAnswer(me, id, "q3")).rejects.toThrow(/brackets/);
    });
    it("does not approve needs-input even by id", async () => {
      const id = await make("Provide two client references");
      expect(await s.approveAnswers(me, id, ["q1"])).toMatchObject({ approved: 0 });
    });
    it("learns a person's wording but never a live figure", async () => {
      const id = await make(PCT_Q, NARR_Q);
      await s.setAnswer(me, id, "q2", { answer: "Subcontractors are pre-qualified and monitored on every site." });
      await s.approveAnswers(me, id, ["q1", "q2"]);
      const lib = await getTenderAnswerModel().find({ organizationId: ORG }).lean();
      expect(lib.map((a) => a.question)).toEqual([NARR_Q]);
    });
    it("reopens an approved answer that is edited or blanked", async () => {
      const id = await ready();
      await s.setAnswer(me, id, "q1", { answer: "95%, checked by hand" });
      expect((await get(id)).questions[0]).toMatchObject({ status: "edited", live: null });
      await s.setAnswer(me, id, "q1", { answer: "" });
      expect((await get(id)).questions[0]!.status).toBe("needs-input");
    });
  });

  describe("concurrent work", () => {
    it("refuses a save based on an old version", async () => {
      const repo = createTenderQuestionnaireRepository();
      const id = await make(PCT_Q);
      const a = (await repo.findByEntityId(ORG, id))!; const b = (await repo.findByEntityId(ORG, id))!;
      await repo.upsert(ORG, { ...a, title: "A" });
      await expect(repo.upsert(ORG, { ...b, title: "B" })).rejects.toMatchObject({ statusCode: 409 });
      expect((await get(id)).title).toBe("A");
    });
    it("saves rows written before versions existed", async () => {
      const id = await make(PCT_Q);
      await getTenderQuestionnaireModel().updateOne({ entityId: id }, { $unset: { rev: 1 } });
      await s.setAnswer(me, id, "q1", { answer: "hand written" });
      expect((await get(id)).questions[0]!.answer).toBe("hand written");
    });
    it("keeps an edit made while drafting runs, and the drafts of the rest", async () => {
      await s.upsertLibraryAnswer(me, { question: NARR_Q, answer: "Subcontractors are pre-qualified before any work starts on site.", approvedBy: "x", approvedAt: "2026-11-01", reviewBy: "2099-01-01" });
      const id = await make(NARR_Q, PCT_Q);
      await getTenderQuestionnaireModel().updateOne({ entityId: id }, { $set: { "questions.1.answer": "", "questions.1.status": "blank" } });
      alice.run.mockImplementationOnce(async () => { await s.setAnswer(me, id, "q1", { answer: "Edited by a person" }); return null; });
      await s.draftQuestionnaire(me, id);
      const q = (await get(id)).questions;
      expect(q[0]).toMatchObject({ answer: "Edited by a person", status: "edited" });
      expect(q[1]!.answer).toMatch(/^90%/);
    });
    it("tells the second of two people editing one answer", async () => {
      const id = await make(NARR_Q);
      const base = (await get(id)).questions[0]!.answer;
      await s.setAnswer(me, id, "q1", { answer: "First", baseAnswer: base });
      await expect(s.setAnswer(me, id, "q1", { answer: "Second", baseAnswer: base })).rejects.toMatchObject({ statusCode: 409 });
    });
  });

  describe("send", () => {
    it("sends exactly what the preview showed, once", async () => {
      const id = await ready();
      const p = await s.previewSubmission(me, id);
      expect(p).toMatchObject({ to: "buyer@example.com", errors: [], canSend: true });
      await s.submitEmail(me, id, { rev: p.rev });
      const mail = send.mock.calls[0]![0] as { to: string[]; subject: string; attachments: Array<{ filename: string }> };
      expect(mail.to).toEqual([p.to]);
      expect(mail.subject).toBe(p.subject);
      expect(mail.attachments.map((a) => a.filename)).toEqual(p.attachments);
      expect(p.attachments).toHaveLength(1);
      expect(await get(id)).toMatchObject({ status: "submitted", sending: null });
      for (const again of [() => s.submitEmail(me, id, {}), () => s.submitEmail(me, id, { force: true }), () => s.setAnswer(me, id, "q1", { answer: "x" }), () => s.draftQuestionnaire(me, id), () => s.approveAnswers(me, id, null)])
        await expect(again()).rejects.toMatchObject({ statusCode: 409 });
      expect(send).toHaveBeenCalledTimes(1);
    });
    it("claims current certifications only when every record proves it", async () => {
      const id = await ready();
      const body = async () => (await s.previewSubmission(me, id)).body;
      expect(await body()).not.toContain("certifications are current");
      await iso();
      expect(await body()).toContain("certifications are current");
      await iso({ name: "ISO 9001", expires: "2020-01-01" });
      expect(await body()).not.toContain("certifications are current");
      expect((await s.previewSubmission(me, id)).subject).toMatch(/completed questionnaire/);
    });
    it("sends one email when clicked many times at once", async () => {
      const id = await ready();
      send.mockImplementation(() => new Promise((r) => setTimeout(r, 50)));
      const { rev } = await s.previewSubmission(me, id);
      const res = await Promise.allSettled([1, 2, 3, 4].map(() => s.submitEmail(me, id, { rev })));
      expect(res.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(send).toHaveBeenCalledTimes(1);
    });
    it("refuses when anything changed after the preview", async () => {
      const id = await ready();
      const { rev } = await s.previewSubmission(me, id);
      await s.updateBid(me, id, { submissionEmail: "other@example.com" });
      await expect(s.submitEmail(me, id, { rev })).rejects.toMatchObject({ statusCode: 409 });
      expect(send).not.toHaveBeenCalled();
    });
    it("blocks an answer whose record has changed since", async () => {
      const id = await ready();
      live = evidence({ training: { ok: 5, total: 10 } });
      expect((await s.previewSubmission(me, id)).errors.join()).toMatch(/no longer match/);
      await expect(s.submitEmail(me, id, {})).rejects.toThrow(/no longer match/);
      live = evidence({ asOf: "2027-01-01" });
      expect((await s.previewSubmission(me, id)).errors).toEqual([]);
    });
    it("blocks unapproved answers and missing addresses", async () => {
      const id = await make(PCT_Q);
      await expect(s.submitEmail(me, id, {})).rejects.toThrow(/not approved/);
      await s.updateBid(me, id, { submissionEmail: "" });
      expect((await s.previewSubmission(me, id)).errors.join()).toMatch(/No email address/);
    });
    it("unlocks after a failed send and allows another try", async () => {
      const id = await ready();
      send.mockRejectedValueOnce(new Error("smtp down"));
      await expect(s.submitEmail(me, id, {})).rejects.toThrow(/smtp/);
      expect(await get(id)).toMatchObject({ status: "ready", sending: null });
      await s.submitEmail(me, id, {});
      expect((await get(id)).status).toBe("submitted");
    });
    it("does not retry an unconfirmed send by itself", async () => {
      const id = await ready();
      const stuck = (ms: number) => getTenderQuestionnaireModel().updateOne({ entityId: id }, { $set: { sending: { id: "x", by: "me", t: new Date(Date.now() - ms).toISOString() } } });
      await stuck(60_000);
      await expect(s.submitEmail(me, id, {})).rejects.toMatchObject({ statusCode: 409 });
      await expect(s.releaseSend(me, id)).rejects.toMatchObject({ statusCode: 409 });
      await stuck(11 * 60_000);
      await expect(s.submitEmail(me, id, {})).rejects.toMatchObject({ statusCode: 409 });
      expect((await s.releaseSend(me, id)).sending).toBeNull();
      await s.submitEmail(me, id, {});
      expect(send).toHaveBeenCalledTimes(1);
    });
    it("is not marked submitted when email is off or paused", async () => {
      for (const mode of ["disabled", "suppressed"]) {
        s = build({ email: createTenderEmailAdapter({ sendTransactional: async () => ({ mode }) } as never) });
        const id = await ready();
        await expect(s.submitEmail(me, id, {})).rejects.toMatchObject({ statusCode: 400, message: expect.stringMatching(/nothing was sent/) });
        expect((await get(id)).status).toBe("ready");
      }
    });
    it("only approvers may approve, send or unlock", async () => {
      const id = await ready();
      await s.updateSettings(me, { approvers: ["boss@example.com"] });
      expect((await s.previewSubmission(me, id)).canSend).toBe(false);
      for (const f of [() => s.submitEmail(me, id, {}), () => s.approveAnswers(me, id, null), () => s.releaseSend(me, id)]) await expect(f()).rejects.toMatchObject({ statusCode: 403 });
    });
    it("is closed to other organisations", async () => {
      const id = await ready();
      for (const f of [() => s.previewSubmission(OTHER, id), () => s.submitEmail(OTHER, id, {}), () => s.releaseSend(OTHER, id)]) await expect(f()).rejects.toMatchObject({ statusCode: 404 });
    });
    it("can still export while a send is running", async () => {
      const id = await ready();
      await getTenderQuestionnaireModel().updateOne({ entityId: id }, { $set: { sending: { id: "x", by: "me", t: new Date().toISOString() } } });
      await expect(s.exportQuestionnaire(me, id, "csv")).resolves.toBeTruthy();
    });
  });

  it("serves preview over HTTP from the real adapters", async () => {
    const made = await request(ctx.app).post("/api/v1/tender/questionnaires").send({ parsed: { questions: [{ id: "q1", ref: "1", section: "", text: "How many injuries in the last 2 years?", type: "text", answer: "", status: "blank", confidence: 0, sources: [], hist: [] }] }, meta: { buyer: "B", title: "T" } });
    expect(made.status).toBe(201);
    expect(made.body.data.questions[0].gap).toMatch(/do not go back/);
    const res = await request(ctx.app).post(`/api/v1/tender/questionnaires/${made.body.data.id}/preview`).send({});
    expect(res.status).toBe(200);
    expect(res.body.data.errors.length).toBeGreaterThan(0);
  });
});
