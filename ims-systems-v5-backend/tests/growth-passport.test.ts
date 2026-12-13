/**
 * Compliance Passport: the engine (stamps, views, MRZ, signing), the service
 * with fake ports (links, requests, verification) and the HTTP routes.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createTestApp, type TestContext } from "./helpers/create-test-app";
import {
  ContractModel,
  PassportRequestModel,
  PassportSettingsModel,
  PassportShareModel,
  PassportViewModel,
  TrustDocumentModel,
  TrustSettingsModel,
} from "../src/modules/growth/repositories/engine.models";
import {
  buildPassport,
  checkDigit,
  defaultSettings,
  readReport,
  signReport,
  verifyReport,
  viewFor,
  type PassportSettings,
} from "../src/modules/growth/engine/passport";
import { createEngineContext, type GrowthEngineDeps, type GrowthMember } from "../src/modules/growth/services/engine-context";
import { createGrowthAlerts } from "../src/modules/growth/services/growth-alerts";
import { createPassportService } from "../src/modules/growth/services/passport.service";
import { DEV_STUB_ORGANIZATION_ID } from "../src/security";
import type { SecurityIdentity } from "../src/security";

const ORG = "org-passport";
const DAY = 86_400_000;
const NOW = new Date("2026-06-15T09:00:00Z");
const inDays = (n: number) => new Date(+NOW + n * DAY).toISOString().slice(0, 10);
const me = { subjectId: "u-admin", organizationId: ORG, email: "admin@acme.example" } as SecurityIdentity;
const members: GrowthMember[] = [{ userId: "u-admin", name: "Ada", email: "admin@acme.example", role: "Super Admin" }];

const docs = [
  { id: "d1", type: "iso9001", issuer: "BSI", validTo: inDays(300), uploadedAt: inDays(-20), verifiedAt: inDays(-19), verifiedBy: "register" },
  { id: "d2", type: "publicLiability", issuer: "Aviva", amount: 10e6, validTo: inDays(20), uploadedAt: inDays(-40) },
  { id: "d3", type: "healthSafetyPolicy", reviewedAt: inDays(-30), uploadedAt: inDays(-30) },
  { id: "d4", type: "iso14001", issuer: "LRQA", validTo: inDays(-3), uploadedAt: inDays(-400) },
];

describe("Compliance Passport engine", () => {
  const settings = (over: Partial<PassportSettings> = {}) => ({ ...defaultSettings(), slug: "acme", ...over });
  const build = (s = settings(), now = NOW) =>
    buildPassport({
      org: { id: ORG, name: "Acme Lifting Ltd", companyNumber: "01234567", sector: "Construction" },
      rating: { value: 82, band: "B", label: "Reliable", tier: 2 },
      compliance: [{ standard: "ISO 9001", auditReady: 91.4 }],
      docs: docs.map((d) => ({ fileId: null, fileName: null, scope: null, validFrom: null, archived: false, amount: null, issuer: null, validTo: null, reviewedAt: null, verifiedAt: null, verifiedBy: null, ...d })) as never,
      events: [
        { type: "contractWon", at: inDays(-5), head: "CONTRACT WON", title: "Public tender", sourceId: "c1" },
        { type: "auditCompleted", at: inDays(-9), head: "INTERNAL AUDIT", title: "Completed", sourceId: "a1" },
      ],
      settings: s,
      now,
    });

  it("turns documents into stamps, by state", () => {
    const p = build();
    expect(p.identity.passportNo).toMatch(/^IMS[0-9A-F]{6}$/);
    expect(p.certifications.map((s) => [s.type, s.state, s.checked])).toEqual([
      ["iso14001", "lapsed", "document"],
      ["iso9001", "valid", "register"],
    ]);
    expect(p.insurance[0]).toMatchObject({ state: "renewing", cover: "£10m" });
    expect(p.policies[0]?.reviewBy).toBeTruthy();
    expect(p.compliance).toEqual([{ standard: "ISO 9001", auditReady: 91 }]);
    expect(p.entries.map((e) => e.type)).toEqual(["contractWon", "auditCompleted"]);
    expect(p.summary).toMatchObject({ stamps: 4, valid: 2, renewing: 1, lapsed: 1 });
  });

  it("writes two 44-character MRZ lines with check digits", () => {
    const [l1, l2] = build().mrz;
    expect(l1).toHaveLength(44);
    expect(l1.startsWith("P<IMSACME<LIFTING<LTD")).toBe(true);
    expect(l2).toHaveLength(44);
    expect(l2.slice(-1)).toBe(checkDigit(l2.slice(0, 43)));
  });

  it("shows each viewer only their sections, and never public cover amounts", () => {
    const s = settings({ sections: { ...defaultSettings().sections, insurance: "public", entries: "shared", compliance: "off" } });
    const p = build(s);
    const pub = viewFor(p, "public", s);
    expect(pub.insurance?.[0]?.cover).toBeNull();
    expect(pub.entries).toBeUndefined();
    expect(pub.hidden).toEqual(expect.arrayContaining(["entries", "compliance"]));
    expect(pub.sharedOnly).toEqual(["entries"]);
    expect(JSON.stringify(pub)).not.toContain("sourceId");
    const shared = viewFor(p, "shared", s);
    expect(shared.insurance?.[0]?.cover).toBe("£10m");
    expect(shared.entries).toHaveLength(2);
    expect(shared.compliance).toBeUndefined();
    const owner = viewFor(p, "owner", s);
    expect(owner.compliance).toHaveLength(1);
    expect(owner.certifications?.[0]?.sourceId).toBeTruthy();
  });

  it("hides the company number when asked", () => {
    const s = settings({ showCompanyNumber: false });
    expect(viewFor(build(s), "public", s).identity.companyNumber).toBeNull();
  });

  it("keeps the same content hash from day to day until the evidence changes", () => {
    expect(build(settings(), new Date(+NOW + 3600_000)).contentHash).toBe(build().contentHash);
    expect(build(settings({ maxEntries: 1 })).contentHash).not.toBe(build().contentHash);
  });

  it("signs copies and verifies them against the live passport", () => {
    const key = Buffer.from("k".repeat(32));
    const p = build();
    const token = signReport(p, key);
    const r = readReport(token, key);
    expect(verifyReport(r, p, "acme")).toMatchObject({ genuine: true, current: true });
    expect(verifyReport(r, build(settings({ maxEntries: 1 })), "acme")).toMatchObject({ genuine: true, current: false });
    expect(readReport(token, Buffer.from("x".repeat(32)))).toBeNull();
    expect(readReport(`${token.split(".")[0]}x.${token.split(".")[1]}`, key)).toBeNull();
    expect(verifyReport(null, p, null).genuine).toBe(false);
  });
});

describe("Compliance Passport service and routes", () => {
  let app: TestContext;
  const models = [PassportSettingsModel, PassportShareModel, PassportViewModel, PassportRequestModel, TrustDocumentModel, TrustSettingsModel, ContractModel];

  function setup(over: Partial<GrowthEngineDeps> = {}) {
    const sent = { notes: [] as string[], emails: [] as Array<{ to: string[]; text: string }> };
    const deps: GrowthEngineDeps = {
      authorizer: { allow: async () => true } as never,
      tender: { organisations: async () => [ORG] } as never,
      orgName: async () => "Acme Lifting Ltd",
      proofSecret: "test-secret-that-is-long-enough-1234567890",
      alerts: {
        members: async () => members,
        notify: async (i) => void sent.notes.push(i.title),
        email: async (i) => (sent.emails.push(i), true),
        createTask: async () => ({ id: "t1" }),
        completeTask: async () => undefined,
      },
      passport: {
        org: async () => ({ name: "Acme Lifting Ltd", companyNumber: "01234567", sector: "Construction" }),
        rating: async () => ({ value: 82, band: "B", label: "Reliable", tier: 2 }),
        compliance: async () => [{ standard: "ISO 9001", auditReady: 88 }],
        events: async () => [{ type: "reviewHeld", at: inDays(-3), head: "MANAGEMENT REVIEW", title: "Held", sourceId: "r1" }],
      },
      setup: { appUrl: "https://app.example", inboundDomain: "", xero: null, quickbooks: null },
      now: () => NOW,
      ...over,
    };
    const ctx = createEngineContext(deps);
    return { svc: createPassportService(ctx, createGrowthAlerts(ctx)), sent };
  }

  beforeAll(async () => {
    app = await createTestApp();
    await Promise.all(models.map((m) => m().init()));
  }, 60_000);
  afterAll(async () => {
    await app?.cleanup();
  });
  beforeEach(async () => {
    for (const m of models) await (m() as unknown as { deleteMany(q: object): Promise<unknown> }).deleteMany({});
    for (const d of docs) await TrustDocumentModel().create({ organizationId: ORG, uploadedBy: "Ada", archived: false, ...d });
    await ContractModel().create({
      organizationId: ORG, id: "c1", buyer: "Secret Council", title: "Secret works", how: "tender", source: "manual",
      start: inDays(-10), end: inDays(355), wonOn: inDays(-12), totalValue: 1e5, annualValue: 1e5, requires: ["iso9001"],
      otherRequirements: [], sector: null, reference: null, tenderId: null, addedAt: inDays(-12),
    });
  });

  it("is off until switched on, and builds from the records", async () => {
    const { svc } = setup();
    const o = await svc.ownerPassport(me);
    expect(o.settings.enabled).toBe(false);
    expect(o.url).toBeNull();
    expect(o.settings.slug).toBe("acme-lifting");
    expect(o.views.owner.entries?.map((e) => e.head)).toEqual(["MANAGEMENT REVIEW", "CONTRACT WON", "CERTIFICATE ADDED", "CERTIFICATE ADDED"]);
    // The buyer and contract title stay private.
    expect(JSON.stringify(o.views)).not.toContain("Secret");
    await expect(svc.publicPassport("acme-lifting", null)).rejects.toThrow(/not available/);
  });

  it("publishes, counts views, and serves a badge", async () => {
    const { svc } = setup();
    const o = await svc.updateSettings(me, { enabled: true, slug: "acme" });
    expect(o.url).toBe("https://app.example/passport/acme");
    const p = await svc.publicPassport("acme", "10.0.0.1");
    expect(p.view.level).toBe("public");
    expect(p.view.entries).toBeUndefined();
    expect(p.requestAccess).toBe(true);
    expect(await svc.badge("acme", "light")).toContain("Acme Lifting Ltd");
    const again = await svc.ownerPassport(me);
    expect(again.activity).toMatchObject({ total: 1, visitors: 1, counts: { public: 1 } });
    await expect(svc.updateSettings(me, { slug: "Bad slug!" })).rejects.toThrow(/Check the passport settings/);
  });

  it("refuses an address another organisation uses", async () => {
    await PassportSettingsModel().create({ organizationId: "other", slug: "acme", enabled: true, sections: {}, entryTypes: {} });
    await expect(setup().svc.updateSettings(me, { enabled: true, slug: "acme" })).rejects.toThrow(/taken/);
  });

  it("issues private links that show shared sections, count views and can be withdrawn", async () => {
    const { svc } = setup();
    const { share, url } = await svc.createShare(me, { audience: "buyer", name: "Leeds City Council", days: 30 });
    const token = url.split("/passport/s/")[1]!;
    const s = await svc.sharedPassport(token, "10.0.0.2");
    expect(s.view.level).toBe("shared");
    expect(s.view.insurance?.[0]?.cover).toBe("£10m");
    expect(s.view.entries?.length).toBeGreaterThan(0);
    const listed = (await svc.ownerPassport(me)).shares[0]!;
    expect(listed).toMatchObject({ id: share.id, views: 1, state: "active", url });
    expect((await svc.ownerPassport(me)).activity.who[0]).toMatchObject({ name: "Leeds City Council", views: 1 });
    await svc.revokeShare(me, share.id);
    await expect(svc.sharedPassport(token, null)).rejects.toMatchObject({ statusCode: 410 });
    await expect(svc.sharedPassport("nope", null)).rejects.toThrow(/not valid/);
  });

  it("expires links on their date", async () => {
    const { url } = await setup().svc.createShare(me, { audience: "investor", name: "Fund", days: 7 });
    const later = setup({ now: () => new Date(+NOW + 8 * DAY) }).svc;
    await expect(later.sharedPassport(url.split("/passport/s/")[1]!, null)).rejects.toMatchObject({ statusCode: 410 });
  });

  it("verifies a printed copy, and notices when the passport has changed", async () => {
    const { svc } = setup();
    await svc.updateSettings(me, { enabled: true, slug: "acme" });
    const r = await svc.report(me, "public");
    expect(r.verifyUrl).toMatch(/^https:\/\/app\.example\/passport\/verify\//);
    expect(await svc.verify(r.token, null)).toMatchObject({ genuine: true, current: true, slug: "acme", name: "Acme Lifting Ltd" });
    await TrustDocumentModel().updateOne({ organizationId: ORG, id: "d3" }, { $set: { archived: true } });
    expect(await svc.verify(r.token, null)).toMatchObject({ genuine: true, current: false });
    expect(await svc.verify("forged.token", null)).toMatchObject({ genuine: false });
  });

  it("takes access requests and answers them with an emailed private link", async () => {
    const { svc, sent } = setup();
    await svc.updateSettings(me, { enabled: true, slug: "acme" });
    await svc.requestAccess("acme", { name: "Sam", email: "sam@buyer.example", company: "Buyer Ltd", audience: "buyer", message: "" });
    expect(sent.notes.some((t) => /Buyer Ltd asked to see your full Compliance Passport/.test(t))).toBe(true);
    const req = (await svc.ownerPassport(me)).requests[0] as { id: string };
    const d = await svc.decideRequest(me, req.id, "sent", 30);
    expect(d.link?.emailed).toBe(true);
    expect(sent.emails.at(-1)).toMatchObject({ to: ["sam@buyer.example"] });
    expect(sent.emails.at(-1)?.text).toContain(d.link!.url);
    await expect(svc.decideRequest(me, req.id, "declined")).rejects.toThrow(/already answered/);
  });

  it("routes: owner page, settings, and the public passport", async () => {
    const o = await request(app.app).get("/api/v1/growth/passport");
    expect(o.status).toBe(200);
    expect(o.body.data.settings.enabled).toBe(false);
    const put = await request(app.app).put("/api/v1/growth/passport/settings").send({ enabled: true, slug: "route-test", sections: { insurance: "off" } });
    expect(put.status).toBe(200);
    expect(put.body.data.settings.sections.insurance).toBe("off");
    expect((await request(app.app).put("/api/v1/growth/passport/settings").send({ sections: { insurance: "maybe" } })).status).toBe(400);
    const pub = await request(app.app).get("/api/v1/public/growth/passport/route-test");
    expect(pub.status).toBe(200);
    expect(pub.body.data.view.identity.passportNo).toMatch(/^IMS/);
    expect(pub.body.data.view.insurance).toBeUndefined();
    const badge = await request(app.app).get("/api/v1/public/growth/passport/route-test/badge.svg");
    expect(badge.status).toBe(200);
    expect(badge.headers["content-type"]).toMatch(/svg/);
    expect((await request(app.app).get("/api/v1/public/growth/passport/nobody")).status).toBe(404);
    const ask = await request(app.app).post("/api/v1/public/growth/passport/route-test/requests").send({ name: "A", email: "a@b.example", company: "B" });
    expect(ask.status).toBe(201);
    expect(await PassportRequestModel().countDocuments({ organizationId: DEV_STUB_ORGANIZATION_ID })).toBe(1);
  });
});
