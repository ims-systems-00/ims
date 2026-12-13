import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createTestApp, type TestContext } from "./helpers/create-test-app";
import { createRelyableNightly } from "../src/modules/relyable";
import { compute, contributions, defaultScope } from "../src/modules/relyable/lib/relyable-rules";
import { getRelyableEvidenceModel } from "../src/modules/relyable/repositories/relyable-evidence.model";
import { createRelyableEvidenceRepository } from "../src/modules/relyable/repositories/relyable-evidence.repository";
import { createRelyableSettingsRepository } from "../src/modules/relyable/repositories/relyable-settings.repository";
import { getRelyableSnapshotModel } from "../src/modules/relyable/repositories/relyable-snapshot.model";
import { createRelyableSnapshotRepository } from "../src/modules/relyable/repositories/relyable-snapshot.repository";
import { createRelyableService } from "../src/modules/relyable/services/relyable.service";
import { createIncidentRepository } from "../src/modules/incidents/repositories/incident.repository";
import { getAuditModel } from "../src/modules/audits/repositories/audit.model";
import { AUDIT_INTERVALS } from "../src/modules/audits/types";
import { getIncidentModel } from "../src/modules/incidents/repositories/incident.model";
import { DEV_STUB_ORGANIZATION_ID as ORG } from "../src/security";

const OTHER = "000000000000000000000099";
const api = "/api/v1";

describe("Time machine HTTP", () => {
  let ctx: TestContext;
  const snapshots = () => createRelyableSnapshotRepository();
  const service = () =>
    createRelyableService({
      settings: createRelyableSettingsRepository(),
      evidence: createRelyableEvidenceRepository(),
      snapshots: snapshots(),
      authorizer: { allow: async () => true },
    });

  async function snap(org: string, at: string, score: number, stored = true) {
    const scope = defaultScope();
    const result = { ...compute({ scope, items: [], now: new Date(at) }), score };
    await snapshots().create(
      org, result, "test",
      stored ? { scope, modules: contributions(result, scope).modules } : undefined
    );
  }

  const history = (from: string, to: string) =>
    request(ctx.app).get(`${api}/relyable/history`).query({ from, to });
  const asOf = (day: string) =>
    request(ctx.app).get(`${api}/relyable/snapshot`).query({ asOf: day });

  beforeAll(async () => {
    ctx = await createTestApp();
  }, 60_000);
  afterAll(async () => {
    await ctx?.cleanup();
  });
  beforeEach(async () => {
    await Promise.all([
      getRelyableSnapshotModel().deleteMany({}),
      getRelyableEvidenceModel().deleteMany({}),
      getIncidentModel().deleteMany({}),
    ]);
  });

  it("returns the last rating per day with a baseline, for this org only", async () => {
    await snap(ORG, "2026-01-01T10:00:00Z", 100);
    await snap(ORG, "2026-02-01T08:00:00Z", 200);
    await snap(ORG, "2026-02-01T20:00:00Z", 250);
    await snap(OTHER, "2026-02-02T08:00:00Z", 999);
    const res = await history("2026-02-01", "2026-02-28");
    expect(res.status).toBe(200);
    expect(res.body.data.firstRecordedOn).toBe("2026-01-01");
    expect(res.body.data.baseline.score).toBe(100);
    expect(res.body.data.points.map((p: { score: number }) => p.score)).toEqual([250]);
  });

  it("uses UTC day boundaries and returns null before the first record", async () => {
    await snap(ORG, "2026-02-01T23:59:59.999Z", 200);
    await snap(ORG, "2026-02-02T00:00:00.000Z", 300);
    expect((await asOf("2026-02-01")).body.data.score).toBe(200);
    expect((await asOf("2026-02-02")).body.data.score).toBe(300);
    expect((await asOf("2026-01-31")).body.data).toBeNull();
  });

  it("flags contributions rebuilt for older snapshots and writes nothing", async () => {
    await snap(ORG, "2026-02-01T10:00:00Z", 200, false);
    await snap(ORG, "2026-03-01T10:00:00Z", 200);
    const before = await getRelyableSnapshotModel().countDocuments();
    const legacy = (await asOf("2026-02-10")).body.data;
    expect(legacy.contributionsEstimated).toBe(true);
    expect(legacy.modules.length).toBeGreaterThan(0);
    const stored = (await asOf("2026-03-10")).body.data;
    expect(stored.contributionsEstimated).toBe(false);
    await createRelyableSettingsRepository().updateScope(
      ORG, { attrs: { lifting: 1, food: 1, vehicles: 1 } }, "test"
    );
    expect((await asOf("2026-03-10")).body.data.modules).toEqual(stored.modules);
    expect(await getRelyableSnapshotModel().countDocuments()).toBe(before);
  });

  it("rejects bad, future and oversized ranges", async () => {
    expect((await asOf("2026-02-31")).status).toBe(400);
    expect((await asOf("2999-01-01")).status).toBe(400);
    expect((await history("2024-01-01", "2026-01-01")).status).toBe(400);
    expect((await history("2026-02-01", "2026-01-01")).status).toBe(400);
  });

  it("nightly writes once per day under concurrency and adds no duplicate evidence", async () => {
    // The ledger's unique key is what makes concurrent writes safe; production
    // has it, so make sure the test database has finished building it too.
    await getRelyableEvidenceModel().init();
    await createRelyableSettingsRepository().getOrCreate(ORG);
    const now = () => new Date("2026-03-01T00:30:00Z");
    const run = () =>
      createRelyableNightly({
        service: { ...service(), listEnabledOrganizationIds: async () => [ORG] },
        now,
      }).run();
    const results = await Promise.all([run(), run(), run()]);
    expect(results.reduce((n, r) => n + r.written, 0)).toBe(1);
    expect(results.every((r) => r.failed === 0)).toBe(true);
    expect(await getRelyableSnapshotModel().countDocuments({ organizationId: ORG })).toBe(1);
    // Each run re-reads register facts onto the ledger; repeats must not pile up.
    const rows = await getRelyableEvidenceModel()
      .find({}, { type: 1, observedAt: 1, source: 1 })
      .lean();
    const keys = rows.map((r) => `${r.type}|${r.observedAt}|${r.source}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("one failing organisation does not stop the rest", async () => {
    const done: string[] = [];
    const result = await createRelyableNightly({
      service: {
        listEnabledOrganizationIds: async () => ["bad", "good"],
        recordNightly: async (org) => {
          if (org === "bad") throw new Error("boom");
          done.push(org);
          return true;
        },
      },
    }).run();
    expect(done).toEqual(["good"]);
    expect(result).toEqual({ written: 1, failed: 1, refreshed: 0 });
  });

  it("lists events for this org, hiding other units and deleted records", async () => {
    const base = {
      description: "d", priority: "P1", raisedBy: "u",
      raisedOn: new Date("2026-02-05T10:00:00Z"),
    };
    await getIncidentModel().create([
      { ...base, organizationId: ORG, reference: "I1", title: "Ours", businessUnitId: "bu1" },
      { ...base, organizationId: ORG, reference: "I2", title: "Other unit", businessUnitId: "bu2" },
      { ...base, organizationId: ORG, reference: "I3", title: "Deleted", deletedAt: new Date() },
      { ...base, organizationId: OTHER, reference: "I4", title: "Other org" },
    ]);
    const res = await request(ctx.app)
      .get(`${api}/time-machine/events`)
      .query({ from: "2026-01-01", to: "2026-06-30" });
    expect(res.status).toBe(200);
    expect(res.body.data.unavailable).toEqual([]);
    expect(res.body.data.events.map((e: { reference: string }) => e.reference)).toEqual(["I1", "I2"]);

    const scoped = await createIncidentRepository().listForTimeline(
      ORG,
      { start: new Date("2026-01-01"), end: new Date("2026-07-01") },
      { mode: "businessUnits", businessUnitIds: ["bu1"], includeUnassigned: false }
    );
    expect(scoped.map((i) => i.reference)).toEqual(["I1"]);
  });

  it("forecasts without writing, and validates the window", async () => {
    const before = await getRelyableSnapshotModel().countDocuments();
    const res = await request(ctx.app).get(`${api}/relyable/forecast`);
    expect(res.status).toBe(200);
    expect(res.body.data.points).toHaveLength(90);
    expect(res.body.data.unavailable).toEqual([]);
    expect(await getRelyableSnapshotModel().countDocuments()).toBe(before);
    expect((await request(ctx.app).get(`${api}/relyable/forecast?days=91`)).status).toBe(400);
  });

  it("lists scheduled dates for this org only, leaving out completed ones", async () => {
    const soon = new Date(Date.now() + 10 * 864e5);
    const base = {
      type: "Internal", focusArea: "f", businessUnitId: "b", complianceBodyId: "c", auditorId: "a",
      interval: AUDIT_INTERVALS[0], createdBy: "u", createdOn: new Date(), startDate: soon,
    };
    await getAuditModel().deleteMany({});
    await getAuditModel().create([
      { ...base, organizationId: ORG, reference: "A1", title: "Planned" },
      { ...base, organizationId: ORG, reference: "A2", title: "Done", completed: { status: true, by: "u", on: new Date() } },
      { ...base, organizationId: ORG, reference: "A3", title: "Far", startDate: new Date(Date.now() + 200 * 864e5) },
      { ...base, organizationId: OTHER, reference: "A4", title: "Theirs" },
    ]);
    const res = await request(ctx.app).get(`${api}/time-machine/upcoming`);
    expect(res.body.data.unavailable).toEqual([]);
    expect(res.body.data.events.map((e: { reference: string }) => e.reference)).toEqual(["A1"]);
  });
});
