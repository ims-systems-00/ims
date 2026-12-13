import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createTestApp, type TestContext } from "./helpers/create-test-app";
import { createTenderModule } from "../src/modules/tender";
import { getTenderAnswerModel } from "../src/modules/tender/repositories/tender-answer.model";
import { getTenderCertificateModel } from "../src/modules/tender/repositories/tender-certificate.model";
import { getTenderQuestionnaireModel } from "../src/modules/tender/repositories/tender-questionnaire.model";
import { getTenderSettingsModel } from "../src/modules/tender/repositories/tender-settings.model";
import { gapTaskDue, resolveTenderRoute } from "../src/modules/tender/lib/tender-v2";
import type { LiveEvidence } from "../src/modules/tender/lib/live-facts";
import type { TenderExportedEvent } from "../src/modules/tender/ports";
import { buildAdvice } from "../src/modules/live-compliance/lib/advice-rules";
import { emptySnapshot } from "../src/modules/live-compliance/services/live-compliance.service";
import { summarise } from "../src/modules/nav-summary/lib/summary-rules";
import { DEV_STUB_ORGANIZATION_ID as ORG } from "../src/security";

/** Release 4 Dec 2026, N4: Tender v2 behind the tender_v2 flag. */

const me = { subjectId: "u1", organizationId: ORG, email: "me@example.com", displayName: "Dana Director" } as never;
const PCT_Q = "What percentage of required training is up to date?";
const evidence = (): LiveEvidence => ({
  asOf: new Date().toISOString().slice(0, 10),
  companyNumber: "04871234",
  training: { ok: 9, total: 10 },
  inspections: null,
  incidents: null,
  documents: null,
});

describe("resolveTenderRoute", () => {
  const env = (orgs = "", kill = false) => ({ orgs, kill });
  it("turns v2 on from the env list, '*', or the organisation's own setting", () => {
    expect(resolveTenderRoute({ env: env("a, b"), organizationId: "b" })).toEqual({ v2: true, reason: "env" });
    expect(resolveTenderRoute({ env: env("*"), organizationId: "z" })).toEqual({ v2: true, reason: "env" });
    expect(resolveTenderRoute({ env: env(), organizationId: "z", orgSetting: true })).toEqual({ v2: true, reason: "setting" });
    expect(resolveTenderRoute({ env: env("a"), organizationId: "z" })).toEqual({ v2: false, reason: "off" });
  });
  it("the kill switch and ?classic=1 always win", () => {
    expect(resolveTenderRoute({ env: env("*", true), organizationId: "z", orgSetting: true }).v2).toBe(false);
    expect(resolveTenderRoute({ env: env("*"), organizationId: "z", classic: true })).toEqual({
      v2: false,
      reason: "classic-requested",
    });
  });
});

describe("gap task due date", () => {
  it("is two working days before the deadline, never in the past", () => {
    const Q = { due: "2026-12-14", dates: {} } as never; // Monday
    expect(gapTaskDue(Q, new Date("2026-12-01"))?.toISOString().slice(0, 10)).toBe("2026-12-10");
    const now = new Date("2026-12-13T09:00:00Z");
    expect(gapTaskDue(Q, now)).toEqual(now);
  });
});

describe("Tender v2 service", () => {
  let ctx: TestContext;
  let alice: { run: ReturnType<typeof vi.fn> };
  const exported: TenderExportedEvent[] = [];
  const fallbacks: Array<{ task: string; why: string }> = [];
  const createTask = vi.fn(async (_i: unknown, input: { name: string }) => ({ id: `task-${createTask.mock.calls.length}`, reference: input.name }));
  const send = vi.fn(async () => undefined as void);
  const build = (p: object = {}) =>
    createTenderModule({
      authorizer: { allow: async () => true },
      email: { send: send as never },
      alice: alice as never,
      liveEvidence: { load: async () => evidence() },
      tasks: { create: createTask as never },
      onExported: (e) => {
        exported.push(e);
      },
      onAliceFallback: (f) => {
        fallbacks.push({ task: f.task, why: f.why });
      },
      aliceTimeoutMs: 50,
      ...p,
    }).service;
  let s: ReturnType<typeof build>;

  beforeAll(async () => {
    ctx = await createTestApp();
    await getTenderQuestionnaireModel().init();
  }, 60_000);
  afterAll(async () => {
    await ctx?.cleanup();
  });
  beforeEach(async () => {
    for (const m of [getTenderQuestionnaireModel(), getTenderCertificateModel(), getTenderAnswerModel(), getTenderSettingsModel()])
      await (m as ReturnType<typeof getTenderQuestionnaireModel>).deleteMany({});
    alice = { run: vi.fn(async () => null) };
    exported.length = 0;
    fallbacks.length = 0;
    createTask.mockClear();
    send.mockClear();
    s = build();
  });

  const make = async (...texts: string[]) =>
    (
      await s.createQuestionnaire(me, {
        parsed: {
          questions: texts.map((text, i) => ({
            id: `q${i + 1}`, ref: `${i + 1}`, section: "", text, type: "text", wordLimit: null,
            answer: "", status: "blank", confidence: 0, sources: [], hist: [],
          })),
        },
        meta: { kind: "questionnaire", buyer: "Halden", title: "Onboarding", submissionEmail: "buyer@example.com", due: "2099-01-31" },
      })
    ).id;
  /** One live-figure answer, approved: ready for sign-off. */
  const ready = async () => {
    const id = await make(PCT_Q);
    await s.approveAnswers(me, id, ["q1"]);
    return id;
  };
  const turnOn = () => s.updateSettings(me, { v2: true });

  it("classic organisations are unchanged: no sign-off needed, v2 routes refused", async () => {
    expect(await s.flags(me)).toEqual({ tender_v2: false, reason: "off" });
    const id = await ready();
    await expect(s.exportQuestionnaire(me, id, "csv")).resolves.toMatchObject({ mime: "text/csv" });
    await expect(s.signOff(me, id)).rejects.toMatchObject({ statusCode: 403 });
    await expect(s.listGaps(me, id)).rejects.toMatchObject({ statusCode: 403 });
    expect(exported).toEqual([]);
  });

  it("the organisation's setting turns v2 on; the kill switch turns it off again", async () => {
    await turnOn();
    expect(await s.flags(me)).toEqual({ tender_v2: true, reason: "setting" });
    expect(await s.flags(me, { classic: true })).toMatchObject({ tender_v2: false });
    s = build({ v2Env: { orgs: "", kill: true } });
    expect(await s.flags(me)).toEqual({ tender_v2: false, reason: "kill-switch" });
  });

  it("export and send need a director's sign-off, recorded by the server", async () => {
    await turnOn();
    const id = await ready();
    await expect(s.exportQuestionnaire(me, id, "csv")).rejects.toMatchObject({
      statusCode: 422,
      message: expect.stringMatching(/director must sign this bid off before you can export/),
    });
    await expect(s.getBid(me, id, "bid")).rejects.toMatchObject({ statusCode: 422 });
    await expect(s.submitEmail(me, id, { force: true })).rejects.toMatchObject({ statusCode: 422 });
    expect(send).not.toHaveBeenCalled();

    const signed = await s.signOff(me, id, { note: "Checked pricing" });
    expect(signed.signoff).toMatchObject({ by: "u1", name: "Dana Director", note: "Checked pricing" });
    expect((await s.getQuestionnaire(me, id)).hist.at(-1)?.what).toBe("Signed off by director");
    await expect(s.signOff(me, id)).rejects.toMatchObject({ statusCode: 409 });

    const file = await s.exportQuestionnaire(me, id, "csv");
    const record = (await s.getQuestionnaire(me, id)).exports.at(-1)!;
    expect(record.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(record.name).toBe(file.name);
    expect(exported).toEqual([
      expect.objectContaining({
        organizationId: ORG,
        actor: { id: "u1", name: "Dana Director" },
        file: expect.objectContaining({ format: "csv", sha256: record.sha256 }),
      }),
    ]);
  });

  it("a signed-off bid is locked until the sign-off is withdrawn", async () => {
    await turnOn();
    const id = await ready();
    await s.signOff(me, id);
    for (const edit of [
      () => s.setAnswer(me, id, "q1", { answer: "Changed" }),
      () => s.approveAnswers(me, id, null),
      () => s.draftQuestionnaire(me, id),
      () => s.setPricing(me, id, { lines: [] }),
    ])
      await expect(edit()).rejects.toMatchObject({ statusCode: 422, message: expect.stringMatching(/Answers are locked/) });
    const withdrawn = await s.withdrawSignOff(me, id);
    expect(withdrawn.signoff).toBeNull();
    await expect(s.setAnswer(me, id, "q1", { answer: "Changed" })).resolves.toBeTruthy();
  });

  it("refuses to sign off an unfinished bid and says why", async () => {
    await turnOn();
    const id = await make(PCT_Q, "Provide two client references");
    await expect(s.signOff(me, id)).rejects.toMatchObject({
      statusCode: 422,
      message: expect.stringMatching(/Not ready to sign off: 1 answer still blank or needing input/),
    });
  });

  it("turns a gap into one owned task, never two", async () => {
    await turnOn();
    const id = await make("Provide two client references");
    const { items } = await s.listGaps(me, id);
    expect(items).toEqual([
      expect.objectContaining({ key: "q:q1", kind: "answer", severity: "blocker", taskId: null }),
    ]);
    const first = await s.makeGapTask(me, id, { key: "q:q1" });
    expect(first).toMatchObject({ created: true, taskId: "task-1" });
    expect(createTask).toHaveBeenCalledWith(
      me,
      expect.objectContaining({
        name: expect.stringMatching(/^Halden bid: Answer question 1/),
        assigneeIds: ["u1"],
        source: { moduleType: "tender", moduleId: id },
        dueDate: expect.any(Date),
      })
    );
    const again = await s.makeGapTask(me, id, { key: "q:q1" });
    expect(again).toMatchObject({ created: false, taskId: "task-1" });
    expect(createTask).toHaveBeenCalledTimes(1);
    expect((await s.listGaps(me, id)).items[0]!.taskId).toBe("task-1");
    await expect(s.makeGapTask(me, id, { key: "q:nope" })).rejects.toMatchObject({ statusCode: 404 });
  });

  it("ALICE explains the bid decision, and the rules answer when ALICE is slow or wrong", async () => {
    await turnOn();
    const id = await ready();
    // Too slow: the rules answer, and the fallback is logged.
    alice.run.mockImplementation(() => new Promise(() => undefined));
    const slow = await s.aliceBid(me, id, "decision");
    expect(slow).toMatchObject({ engine: "rules", verdict: expect.any(String), headline: expect.any(String) });
    expect(fallbacks).toEqual([{ task: "decision", why: "timeout" }]);
    // Unusable JSON.
    alice.run.mockResolvedValue({ hello: "world" });
    expect(await s.aliceBid(me, id, "review")).toMatchObject({ engine: "rules" });
    expect(fallbacks.at(-1)).toEqual({ task: "review", why: "invalid-json" });
    // ALICE may not overturn the rules' verdict.
    alice.run.mockResolvedValue({ verdict: slow.verdict === "bid" ? "no-bid" : "bid", headline: "Different", reasons: [] });
    expect(await s.aliceBid(me, id, "decision")).toMatchObject({ engine: "rules", verdict: slow.verdict });
    expect(fallbacks.at(-1)).toEqual({ task: "decision", why: "verdict-mismatch" });
    // A good answer is used as is.
    alice.run.mockResolvedValue({ verdict: slow.verdict, headline: "Strong fit", reasons: ["ISO 45001 held"] });
    expect(await s.aliceBid(me, id, "decision")).toEqual({
      verdict: slow.verdict, headline: "Strong fit", reasons: ["ISO 45001 held"], engine: "alice",
    });
    expect(alice.run).toHaveBeenLastCalledWith("explain", expect.objectContaining({ tenant: expect.any(String) }));
    alice.run.mockResolvedValue({ executiveSummary: "We are ready.", coverLetter: "Dear buyer", winThemes: ["Safety"] });
    expect(await s.aliceBid(me, id, "summary")).toMatchObject({ engine: "alice", winThemes: ["Safety"] });
  });

  it("counts bids awaiting sign-off for the sidebar, on v2 only", async () => {
    await ready();
    expect(await s.overview(me)).toMatchObject({ v2: false, awaitingSignoff: 0 });
    await turnOn();
    const id = await ready();
    expect(await s.overview(me)).toMatchObject({ v2: true, awaitingSignoff: 2, nextDeadline: "2099-01-31" });
    await s.signOff(me, id);
    expect(await s.overview(me)).toMatchObject({ awaitingSignoff: 1 });
  });

  it("serves the v2 routes over HTTP, refusing organisations without the flag", async () => {
    const id = await ready();
    const off = await request(ctx.app).post(`/api/v1/tender/questionnaires/${id}/sign-off`).send({});
    expect(off.status).toBe(403);
    const flags = await request(ctx.app).get("/api/v1/tender/flags");
    expect(flags.status).toBe(200);
    expect(flags.body.data).toMatchObject({ tender_v2: false });
  });
});

describe("Tender in the brief and the sidebar", () => {
  const TODAY = "2026-12-08";
  const bid = (p: object) => ({ id: "t1", buyer: "Halden", title: "Onboarding", due: null, blank: 0, allApproved: false, signedOff: false, ...p });

  it("lists bids due within a week and finished bids waiting for sign-off", () => {
    const advice = buildAdvice({
      ...emptySnapshot(TODAY, ["ISO 9001"]),
      tenders: {
        tracked: true,
        items: [
          bid({ id: "due", due: "2026-12-10", blank: 2 }),
          bid({ id: "sign", due: "2027-02-01", allApproved: true }),
          bid({ id: "later", due: "2027-02-01" }),
        ],
      },
    }).filter((a) => a.module === "tender");
    expect(advice.map((a) => [a.id, a.severity, a.title])).toEqual(
      expect.arrayContaining([
        ["tender-due-due-2026-12-10", "high", "Halden: Onboarding due in 2 days"],
        ["tender-signoff-sign", "med", "Halden: Onboarding is waiting for director sign-off"],
      ])
    );
    expect(advice).toHaveLength(2);
    expect(advice.find((a) => a.id.startsWith("tender-due"))?.why).toBe("Before it goes: 2 answers still blank, not signed off.");
  });

  it("shows nothing for classic organisations (untracked)", () => {
    const advice = buildAdvice({
      ...emptySnapshot(TODAY, ["ISO 9001"]),
      tenders: { tracked: false, items: [bid({ due: "2026-12-09" })] },
    });
    expect(advice.filter((a) => a.module === "tender")).toEqual([]);
  });

  it("adds an 'awaiting sign-off' line to the sidebar", () => {
    const item = summarise(
      "tender",
      { open: 3, dueSoon: 0, dueNow: 0, questions: 10, ready: 10, awaitingSignoff: 2 },
      new Date(`${TODAY}T09:00:00Z`)
    );
    expect(JSON.stringify(item)).toContain("bids awaiting sign-off");
  });
});
