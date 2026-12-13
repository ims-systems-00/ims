import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createTestApp, type TestContext } from "./helpers/create-test-app";
import ft from "./fixtures/growth/find-a-tender.json";
import { createEventBus } from "../src/infrastructure/events/event-bus";
import { createGrowthEvidenceAdapter } from "../src/modules/growth/adapters/evidence";
import { createNoticeSources } from "../src/modules/growth/adapters/sources";
import { createGrowthTrainingAdapter } from "../src/modules/growth/adapters/tender";
import { FeedBackoffError, NoOpGrowthAliceAdapter, type GrowthBid, type GrowthTenderPort, type NoticeSource } from "../src/modules/growth/ports";
import { getFeedModel, getGrowthSettingsModel, getNoticeModel, getOpportunityModel, getUsageModel } from "../src/modules/growth/repositories/growth.models";
import { createNoticeRepository } from "../src/modules/growth/repositories/notice.repository";
import { createOpportunityRepository, defaultSettings } from "../src/modules/growth/repositories/opportunity.repository";
import { createFeedImporter } from "../src/modules/growth/services/feed-importer";
import { createGrowthRuntime } from "../src/modules/growth/services/growth-runtime";
import { createGrowthService } from "../src/modules/growth/services/growth.service";
import { getTenderCertificateModel } from "../src/modules/tender/repositories/tender-certificate.model";
import { getTenderQuestionnaireModel } from "../src/modules/tender/repositories/tender-questionnaire.model";
import { DEV_STUB_ORGANIZATION_ID as ORG } from "../src/security";
import { ENFORCED_RESOURCE_TYPES, NAV_CAPABILITY_RESOURCE_TYPES } from "../src/security/openfga/enforced-resources";

const OTHER = "000000000000000000000099";
const api = "/api/v1/growth";
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();
const ATTACH = "https://www.contractsfinder.service.gov.uk/Notice/Attachment/07953e66-a290-4887-b50a-4ff8104481ef";

const notice = (ocid: string, p: Record<string, unknown> = {}) => ({
  source: "find-a-tender", ocid, releaseId: ocid, releasedAt: inDays(-1), title: "Lift maintenance", buyer: "Council",
  description: "Lifts", value: 500_000, deadline: inDays(30), cpv: [{ id: "50750000", description: "Lift-maintenance services" }],
  regions: [], criteriaText: "", portalUrl: "https://portal.example/", documents: [], status: "open", dedupeKey: ocid, contentHash: ocid, ...p,
});
const body = (p = {}) => ({
  enabled: true, cpv: ["50750000"], keywords: [], regions: [], minValue: null, maxValue: null, minDays: 7, excludeKeywords: [], competences: [], ...p,
});

describe("Growth", () => {
  let ctx: TestContext;
  const notices = () => createNoticeRepository();
  const opps = () => createOpportunityRepository();
  const add = async (...rows: object[]) => (await getNoticeModel().create(rows as never)) as unknown as Array<{ _id: unknown }>;
  const put = (p = {}) => request(ctx.app).put(`${api}/settings`).send(body(p));
  const overview = async () => (await request(ctx.app).get(`${api}/overview`)).body.data;

  beforeAll(async () => {
    ctx = await createTestApp();
    await Promise.all([getNoticeModel().init(), getFeedModel().init(), getOpportunityModel().init(), getUsageModel().init(), getTenderQuestionnaireModel().init()]);
  }, 60_000);
  afterAll(async () => { await ctx?.cleanup(); });
  beforeEach(async () => {
    for (const m of [getNoticeModel(), getFeedModel(), getOpportunityModel(), getGrowthSettingsModel(), getUsageModel(), getTenderQuestionnaireModel(), getTenderCertificateModel()])
      await (m as ReturnType<typeof getNoticeModel>).deleteMany({});
  });

  it("is enforced by OpenFGA and shown in navigation checks", () => {
    expect(ENFORCED_RESOURCE_TYPES.has("growth")).toBe(true);
    expect(NAV_CAPABILITY_RESOURCE_TYPES).toContain("growth");
  });

  describe("profile and list", () => {
    it("is off until a profile is confirmed", async () => {
      await add(notice("a"));
      expect(await overview()).toMatchObject({ enabled: false, opportunities: [] });
      expect((await put()).status).toBe(200);
      const o = await overview();
      expect(o.opportunities).toHaveLength(1);
      expect(o.opportunities[0].fit.score).toBeNull();
      await put({ enabled: false });
      expect((await overview()).opportunities).toEqual([]);
    });
    it.each([{ cpv: [] }, { cpv: ["5x"] }, { regions: ["XX"] }, { minValue: 5, maxValue: 1 }, { minDays: -1 }])("rejects %j", async (p) => {
      expect((await put(p)).status).toBe(400);
    });
    it("scores from live certificates and reports stale feeds", async () => {
      await add(notice("a", { criteriaText: "ISO 9001, ISO 14001 and ISO 45001 must be held." }));
      for (const n of ["ISO 9001", "ISO 14001"])
        await request(ctx.app).post("/api/v1/tender/library/certificates").send({ name: n, expires: "2030-01-01" });
      await put();
      const o = await overview();
      expect(o.opportunities[0].fit).toMatchObject({ score: 52, known: 3, total: 3 });
      expect(o.feeds.every((f: { stale: boolean }) => f.stale)).toBe(true);
    });
    it("shows one card when both sources publish a notice", async () => {
      await add(notice("a", { dedupeKey: "k" }), notice("b", { dedupeKey: "k", source: "contracts-finder" }));
      await put();
      expect((await overview()).opportunities.map((x: { source: string }) => x.source)).toEqual(["Find a Tender"]);
    });
    it("drops withdrawn notices and flags a moved deadline", async () => {
      await add(notice("a"), notice("b"));
      await put();
      await notices().apply({ kind: "close", source: "find-a-tender", ocid: "a", releasedAt: inDays(0) });
      await getNoticeModel().updateOne({ ocid: "b" }, { deadline: inDays(40) });
      await put();
      const list = (await overview()).opportunities;
      expect(list).toHaveLength(1);
      expect(list[0].deadlineChangedFrom).toBeTruthy();
    });
  });

  describe("permissions and tenancy", () => {
    const build = (allow: (action: string) => boolean) => createGrowthService({
      authorizer: { allow: async (c) => allow(c.action) }, notices: notices(), opportunities: opps(), evidence: createGrowthEvidenceAdapter(),
      alice: new NoOpGrowthAliceAdapter(), tender: {} as GrowthTenderPort, training: createGrowthTrainingAdapter(), feedEnabled: false, aiDailyCap: 0,
    });
    const me = { subjectId: "u", organizationId: ORG } as never;
    it("checks the right action for each operation", async () => {
      const none = build(() => false);
      const read = build((a) => a === "read");
      const edit = build((a) => a === "read" || a === "update");
      const pass = { reason: "other" as const };
      await expect(none.overview(me)).rejects.toThrow(/permission/);
      await expect(none.getSettings(me)).rejects.toThrow(/permission/);
      await expect(read.pass(me, "x", pass)).rejects.toThrow(/permission/);
      await expect(read.restore(me, "x")).rejects.toThrow(/permission/);
      await expect(read.startBid(me, "x")).rejects.toThrow(/permission/);
      await expect(edit.updateSettings(me, body())).rejects.toThrow(/permission/);
      const withBids = (allow: (a: string) => boolean) => createGrowthService({
        authorizer: { allow: async (c) => allow(c.action) }, notices: notices(), opportunities: opps(), evidence: createGrowthEvidenceAdapter(),
        alice: new NoOpGrowthAliceAdapter(), tender: { listBids: async () => [] } as unknown as GrowthTenderPort, training: createGrowthTrainingAdapter(), feedEnabled: false, aiDailyCap: 0,
      });
      expect((await withBids((a) => a === "read").overview(me)).canManage).toBe(false);
      expect((await withBids(() => true).overview(me)).canManage).toBe(true);
      await expect(read.overview(null)).rejects.toThrow();
      await expect(read.overview({ subjectId: "u" } as never)).rejects.toThrow(/Organisation/);
    });
    it("never serves or changes another organisation's opportunity", async () => {
      await add(notice("a"));
      await opps().saveSettings({ ...defaultSettings(OTHER), ...body() });
      const [n] = await notices().listOpen(new Date());
      await opps().saveMatch(OTHER, n!.id, { relevance: 1, matchReasons: [], fit: { version: "1", score: null, known: 0, total: 0, reasons: [] }, why: "", whySource: "template", whyHash: "", seenDeadline: null, deadlineChangedFrom: null });
      const id = (await opps().list(OTHER))[0]!.id;
      const at = `${api}/opportunities/${id}`;
      expect((await request(ctx.app).get(at)).status).toBe(404);
      expect((await request(ctx.app).post(`${at}/pass`).send({ reason: "other" })).status).toBe(404);
      expect((await request(ctx.app).post(`${at}/restore`)).status).toBe(404);
      expect((await request(ctx.app).post(`${at}/start-bid`)).status).toBe(404);
      expect((await opps().find(OTHER, id))!.status).toBe("open");
      expect((await overview()).opportunities).toEqual([]);
      expect((await request(ctx.app).get(`${api}/opportunities/not-an-id`)).status).toBe(404);
    });
  });

  it("passes with a reason, survives a re-match, and undoes", async () => {
    await add(notice("a"));
    await put();
    const { id } = (await overview()).opportunities[0];
    const at = `${api}/opportunities/${id}`;
    expect((await request(ctx.app).post(`${at}/pass`).send({ reason: "nope" })).status).toBe(400);
    expect((await request(ctx.app).post(`${at}/pass`).send({ reason: "too-small" })).status).toBe(200);
    expect((await request(ctx.app).post(`${at}/pass`).send({ reason: "too-small" })).status).toBe(409);
    expect((await request(ctx.app).post(`${at}/start-bid`)).status).toBe(409);
    await put();
    expect((await overview()).opportunities[0].status).toBe("passed");
    expect((await request(ctx.app).post(`${at}/restore`)).body.data).toMatchObject({ status: "open", pass: null });
  });

  describe("start bid", () => {
    const ready = async (p = {}) => { await add(notice("a", p)); await put(); return (await overview()).opportunities[0].id as string; };
    const settled = async (id: string) => {
      for (let i = 0; i < 100; i += 1) {
        const o = (await request(ctx.app).get(`${api}/opportunities/${id}`)).body.data;
        if (o.bid && o.bid.state !== "importing") return o;
        await new Promise((r) => setTimeout(r, 50));
      }
      throw new Error("import did not finish");
    };
    it("creates exactly one bid from concurrent and repeated clicks", async () => {
      const id = await ready();
      const go = () => request(ctx.app).post(`${api}/opportunities/${id}/start-bid`);
      const res = await Promise.all([go(), go(), go()]);
      expect(res.map((r) => r.status)).toEqual([202, 202, 202]);
      const o = await settled(id);
      expect(o).toMatchObject({ status: "bidding", bid: { state: "needs-pack", questions: 0 } });
      await go();
      await settled(id);
      const bids = await getTenderQuestionnaireModel().find({ organizationId: ORG }).lean();
      expect(bids).toHaveLength(1);
      expect(bids[0]).toMatchObject({ kind: "tender", buyer: "Council", contractValue: 500_000, portalUrl: "https://portal.example/" });
      expect((await overview()).kpis).toMatchObject({ pipeline: 500_000, inProgress: 1 });
    });
    it("downloads a government file, drafts and rescores", async () => {
      const text = "1. Do you hold ISO 9001 certification?\n2. Describe your approach to site safety?\nThe contractor must hold ISO 14001 certification at all times.";
      const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(text, { headers: { "content-type": "text/plain" } }));
      try {
        const id = await ready({ documents: [{ title: "ITT", url: ATTACH, format: null, downloadable: true }, { title: "Portal", url: "https://evil.example/x", format: null, downloadable: false }] });
        await request(ctx.app).post(`${api}/opportunities/${id}/start-bid`);
        const o = await settled(id);
        expect(o.bid).toMatchObject({ state: "ready", files: [{ name: "ITT.txt", state: "added" }] });
        expect(o.bid.questions).toBeGreaterThanOrEqual(2);
        expect(spy.mock.calls.map((c) => String(c[0]))).toEqual([ATTACH]);
        expect(spy.mock.calls[0]![1]).toMatchObject({ redirect: "error" });
        expect(JSON.stringify(o.bid)).not.toContain(ATTACH);
        const q = await getTenderQuestionnaireModel().findOne({}).lean();
        expect(q!.documents).toHaveLength(1);
      } finally { spy.mockRestore(); }
    });
    it("keeps the bid when a download fails and can retry without duplicating files", async () => {
      const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("", { status: 503 }));
      try {
        const id = await ready({ documents: [{ title: "ITT", url: ATTACH, format: null, downloadable: true }] });
        const go = () => request(ctx.app).post(`${api}/opportunities/${id}/start-bid`);
        await go();
        expect((await settled(id)).bid).toMatchObject({ state: "needs-pack", files: [{ state: "failed", error: "Download failed (503)" }] });
        spy.mockImplementation(async () => new Response("1. Do you hold ISO 9001?\n2. Describe your safety policy?", { headers: { "content-type": "text/plain" } }));
        await go();
        expect((await settled(id)).bid.state).toBe("ready");
        await go();
        const q = await getTenderQuestionnaireModel().find({}).lean();
        expect(q).toHaveLength(1);
        expect(q[0]!.documents).toHaveLength(1);
      } finally { spy.mockRestore(); }
    });
    it("stops at the first refusal and links the files", async () => {
      const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("", { status: 403 }));
      try {
        const id = await ready({ documents: ["1", "2", "3"].map((n) => ({ title: `F${n}`, url: ATTACH.replace(/1ef$/, `1e${n}`), format: null, downloadable: true })) });
        await request(ctx.app).post(`${api}/opportunities/${id}/start-bid`);
        const { bid } = await settled(id);
        expect(spy).toHaveBeenCalledTimes(1);
        expect(bid.files).toHaveLength(3);
        for (const f of bid.files) expect(f).toMatchObject({ state: "failed", error: expect.stringMatching(/does not allow/), url: expect.stringContaining("contractsfinder") });
      } finally { spy.mockRestore(); }
    });
    it("refuses a closed tender, and passes on a tender permission error", async () => {
      const id = await ready();
      await getNoticeModel().updateOne({}, { status: "closed" });
      expect((await request(ctx.app).post(`${api}/opportunities/${id}/start-bid`)).status).toBe(400);
      await getNoticeModel().updateOne({}, { status: "open" });
      const denied: Partial<GrowthTenderPort> = { findByNotice: async () => null, createBid: async (): Promise<GrowthBid> => { throw new Error("no tender permission"); } };
      const s = createGrowthService({
        authorizer: { allow: async () => true }, notices: notices(), opportunities: opps(), evidence: createGrowthEvidenceAdapter(), alice: new NoOpGrowthAliceAdapter(),
        tender: denied as GrowthTenderPort, training: createGrowthTrainingAdapter(), feedEnabled: false, aiDailyCap: 0,
      });
      await expect(s.startBid({ subjectId: "u", organizationId: ORG } as never, id)).rejects.toThrow(/tender permission/);
      expect((await opps().find(ORG, id))).toMatchObject({ status: "open", bid: null });
      expect((await request(ctx.app).post(`${api}/opportunities/${id}/start-bid`)).status).toBe(202);
      await settled(id);
    });
  });

  describe("feed", () => {
    const now = new Date("2026-11-30T06:00:00Z");
    const source = (fetchPage: NoticeSource["fetchPage"], id: NoticeSource["id"] = "find-a-tender"): NoticeSource => ({ id, fetchPage });
    const importer = (s: NoticeSource[], at = now) => createFeedImporter({ sources: s, notices: notices(), now: () => at, pauseMs: 0, retries: 0 });
    const feed = () => getFeedModel().findOne({ source: "find-a-tender" }).lean();
    const release = (date: string, deadline: string, tag = "tender") => ({ ...ft.releases[0], ocid: "o1", date, tag: [tag], tender: { ...ft.releases[0]!.tender, tenderPeriod: { endDate: deadline } } });

    it("lets the newest release win in any order, and is repeatable", async () => {
      const newer = release("2026-11-29T10:00:00Z", "2027-02-01T00:00:00Z", "tenderUpdate");
      const older = release("2026-11-28T10:00:00Z", "2027-01-01T00:00:00Z");
      const run = () => importer([source(async () => ({ releases: [newer, older], next: null }))]).run();
      await run(); await run();
      const rows = await getNoticeModel().find().lean();
      expect(rows).toHaveLength(1);
      expect(rows[0]!.deadline).toBe("2027-02-01T00:00:00.000Z");
    });
    it("keeps a cancelled notice closed when its older tender release arrives later", async () => {
      const rel = [release("2026-11-29T10:00:00Z", "2027-02-01T00:00:00Z", "tenderCancellation"), release("2026-11-28T10:00:00Z", "2027-02-01T00:00:00Z")];
      await importer([source(async () => ({ releases: rel, next: null }))]).run();
      expect(await notices().listOpen(now)).toEqual([]);
    });
    it("moves the watermark only past whole windows and resumes there", async () => {
      let calls = 0;
      const froms: string[] = [];
      await importer([source(async ({ from }) => {
        froms.push(from.toISOString());
        if (++calls === 4) throw new FeedBackoffError("429", 11_000);
        return { releases: [], next: null };
      })]).run();
      const f = (await feed())!;
      expect(f.watermark).toBe(froms[3]);
      expect(f.nextAttemptAt).toBe("2026-11-30T06:00:11.000Z");
      expect(f.lastSuccessAt).toBeNull();
      let hits = 0;
      await importer([source(async () => { hits += 1; return { releases: [], next: null }; })]).run();
      expect(hits).toBe(0);
      const later = new Date(now.getTime() + 12_000);
      const resumed: Date[] = [];
      await importer([source(async ({ from }) => { resumed.push(from); return { releases: [], next: null }; })], later).run();
      expect(resumed[0]!.getTime()).toBeLessThan(Date.parse(froms[3]!));
      expect((await feed())!.watermark).toBe(later.toISOString());
    });
    it("waits out a short rate limit and carries on in the same run", async () => {
      let calls = 0;
      const waits: number[] = [];
      const res = await createFeedImporter({
        sources: [source(async () => { if (++calls === 3) throw new FeedBackoffError("Request failed (429)", 120_000); return { releases: [], next: null }; })],
        notices: notices(), now: () => now, pauseMs: 0, sleep: async (ms) => { waits.push(ms); },
      }).run();
      expect(waits.filter((w) => w === 120_000)).toHaveLength(1);
      expect(res["find-a-tender"]).toBe(0);
      const f = (await feed())!;
      expect(f.lastSuccessAt).not.toBeNull();
      expect(f.lastError).toBeNull();
    });
    it("lets only one importer run", async () => {
      let active = 0; let peak = 0; let total = 0;
      const s = source(async () => { total += 1; peak = Math.max(peak, ++active); await new Promise((r) => setTimeout(r, 2)); active -= 1; return { releases: [], next: null }; });
      const res = await Promise.all([importer([s]).run(), importer([s]).run()]);
      expect(peak).toBe(1);
      expect(res.filter((r) => r["find-a-tender"] === null)).toHaveLength(1);
      expect(total).toBe(45);
    });
    it("keeps going when one source fails and stops on a repeated page", async () => {
      const ok = source(async () => ({ releases: [], next: null }), "contracts-finder");
      const loop = source(async () => ({ releases: [{}], next: "same" }));
      const res = await importer([loop, ok]).run();
      expect(res).toEqual({ "find-a-tender": null, "contracts-finder": 0 });
      expect((await feed())!.lastError).toMatch(/repeated/);
    });

    describe("HTTP adapter", () => {
      const call = async (res: Response | Error, next: string | null = null) => {
        const fetchFn = vi.fn(async (_u: unknown) => { if (res instanceof Error) throw res; return res; });
        const all = createNoticeSources(fetchFn as never);
        const out = await all[0]!.fetchPage({ from: now, to: now, next }).catch((e) => e);
        return { out, url: String(fetchFn.mock.calls[0]![0]) };
      };
      it("never sends the stages filter and takes only the cursor from links", async () => {
        const { out, url } = await call(Response.json({ releases: [], links: { next: "https://evil.example/?cursor=abc=" } }), "c1");
        expect(url).not.toContain("stages");
        expect(url).toMatch(/^https:\/\/www\.find-tender\.service\.gov\.uk\/.*cursor=c1/);
        expect(out).toEqual({ releases: [], next: "abc=" });
      });
      it.each([[429, { "retry-after": "11" }, 11_000], [503, {}, 900_000], [403, {}, 300_000]])("backs off on %s", async (status, headers, ms) => {
        const { out } = await call(new Response("", { status: status as number, headers: headers as Record<string, string> }));
        expect(out).toBeInstanceOf(FeedBackoffError);
        expect(out.retryAfterMs).toBe(ms);
      });
      it("treats HTML, empty bodies and network errors as failures", async () => {
        for (const r of [new Response("<html>"), Response.json({}), new Error("net")])
          expect((await call(r)).out).toBeInstanceOf(FeedBackoffError);
      });
    });
  });

  it("caps ALICE calls per day", async () => {
    const take = () => notices().takeAiCall("2026-11-30", 2);
    expect([await take(), await take(), await take()]).toEqual([true, true, false]);
    expect(await notices().takeAiCall("2026-11-30", 0)).toBe(false);
  });

  it("does not start when the feed is off, and re-matches once after changes", async () => {
    const match = vi.fn(async () => 0);
    const make = (feedEnabled: boolean, bus = createEventBus()) => ({ bus, rt: createGrowthRuntime({
      importer: { run: async () => ({}) }, notices: notices(), opportunities: opps(), service: { matchOrganization: match }, bus, feedEnabled, sourceCount: 2, debounceMs: 10,
    }) });
    const off = make(false); off.rt.start();
    expect(off.bus.listenerCount("record.changed")).toBe(0);
    const on = make(true); on.rt.start();
    const e = { organizationId: ORG, method: "PUT", path: "", actorUserId: null, at: new Date() };
    for (const module of ["tender", "training", "risks"]) on.bus.emit("record.changed", { ...e, module });
    await new Promise((r) => setTimeout(r, 60));
    on.rt.stop();
    expect(match).toHaveBeenCalledTimes(1);
    expect(on.bus.listenerCount("record.changed")).toBe(0);
  });
});
