/**
 * The stored rating must always match a fresh scoring: after a deploy changes
 * the model, after evidence lapses with the date, and on every screen that
 * reads it. Runs against the test database so the stored round trip
 * (Mongo → snapshot → fingerprint) is what is checked.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestApp, type TestContext } from "./helpers/create-test-app";
import { createRelyableNightly } from "../src/modules/relyable";
import {
  MODEL_VERSION,
  compute,
  defaultScope,
} from "../src/modules/relyable/lib/relyable-rules";
import { getRelyableEvidenceModel } from "../src/modules/relyable/repositories/relyable-evidence.model";
import { createRelyableEvidenceRepository } from "../src/modules/relyable/repositories/relyable-evidence.repository";
import { getRelyableSettingsModel } from "../src/modules/relyable/repositories/relyable-settings.model";
import { createRelyableSettingsRepository } from "../src/modules/relyable/repositories/relyable-settings.repository";
import { getRelyableSnapshotModel } from "../src/modules/relyable/repositories/relyable-snapshot.model";
import { createRelyableSnapshotRepository } from "../src/modules/relyable/repositories/relyable-snapshot.repository";
import { createRelyableService } from "../src/modules/relyable/services/relyable.service";
import type { RelyableEvidenceCollectorPort } from "../src/modules/relyable/ports";
import type { SecurityIdentity } from "../src/security";
import { DEV_STUB_ORGANIZATION_ID as ORG } from "../src/security";

const identity = { subjectId: "user-1", organizationId: ORG } as SecurityIdentity;
const today = () => new Date().toISOString().slice(0, 10);

describe("Relyable rating stays up to date", () => {
  let ctx: TestContext;
  let collects = 0;
  const collector: RelyableEvidenceCollectorPort = {
    async collect() {
      collects += 1;
      return [
        {
          type: "fin.insurance.el",
          status: "valid",
          observedAt: today(),
          validUntil: "2099-01-01T00:00:00.000Z",
          level: 3,
          source: "module:documents",
          payload: {},
          subject: { kind: "certificate", id: "fin.insurance.el" },
        },
      ];
    },
  };
  const service = () =>
    createRelyableService({
      settings: createRelyableSettingsRepository(),
      evidence: createRelyableEvidenceRepository(),
      snapshots: createRelyableSnapshotRepository(),
      authorizer: { allow: async () => true },
      collectors: [collector],
    });
  const snapshotCount = () => getRelyableSnapshotModel().countDocuments({ organizationId: ORG });

  /** A stored rating as an older deploy would have left it. */
  async function storeOld(over: { score: number; modelVersion?: string }) {
    const scope = defaultScope();
    const result = {
      ...compute({ scope, items: [] }),
      score: over.score,
      modelVersion: over.modelVersion ?? MODEL_VERSION,
    };
    await createRelyableSnapshotRepository().create(ORG, result, "old", {
      scope,
      modules: [],
    });
  }

  beforeAll(async () => {
    ctx = await createTestApp();
  }, 60_000);
  afterAll(async () => {
    await ctx?.cleanup();
  });
  beforeEach(async () => {
    collects = 0;
    await Promise.all([
      getRelyableSnapshotModel().deleteMany({}),
      getRelyableEvidenceModel().deleteMany({}),
      getRelyableSettingsModel().deleteMany({}),
    ]);
  });

  it("replaces a rating scored by an older model as soon as it is read", async () => {
    await storeOld({ score: 799, modelVersion: "2026.11" });
    const dash = await service().getDashboard(identity);
    expect(dash.rating).not.toBe(799);
    expect(dash.modelVersion).toBe(MODEL_VERSION);
    const latest = await createRelyableSnapshotRepository().latest(ORG);
    expect(latest).toMatchObject({ score: dash.rating, reason: "model-upgrade" });
  });

  it("rewrites a stored rating that no longer matches the evidence", async () => {
    await service().getDashboard(identity);
    await storeOld({ score: 912 });
    const dash = await service().getDashboard(identity);
    expect(dash.rating).not.toBe(912);
    expect((await createRelyableSnapshotRepository().latest(ORG))?.reason).toBe("drift");
  });

  it("writes nothing when the stored rating is current (stored round trip is stable)", async () => {
    await service().getDashboard(identity);
    const before = await snapshotCount();
    await service().getDashboard(identity);
    await service().getRating(identity);
    expect(await service().refreshStale(ORG)).toBe(false);
    expect(await snapshotCount()).toBe(before);
  });

  it("shows one rating everywhere: headline, module rows and raise plan agree", async () => {
    await storeOld({ score: 799, modelVersion: "2026.11" });
    const dash = await service().getDashboard(identity);
    const rows = dash.modules.reduce((n, m) => n + m.points, 0);
    expect(rows).toBe(dash.rating);
    if (dash.plan) expect(dash.plan.from).toBe(dash.rating);
    const stored = await createRelyableSnapshotRepository().latest(ORG);
    expect(stored?.score).toBe(dash.rating);
  });

  it("re-reads modules once per day, not on every load", async () => {
    await service().getDashboard(identity);
    await service().getDashboard(identity);
    expect(collects).toBe(1);
    await getRelyableSettingsModel().updateOne(
      { organizationId: ORG },
      { $set: { lastSyncedAt: new Date(Date.now() - 2 * 86_400_000) } }
    );
    await service().getDashboard(identity);
    expect(collects).toBe(2);
  });

  it("scores today's register facts over an older ledger copy", async () => {
    await service().getDashboard(identity); // ledger now holds "register.hse: clear"
    await getRelyableSettingsModel().updateOne(
      { organizationId: ORG },
      { $set: { "facts.enforcement": true } }
    );
    const dash = await service().getDashboard(identity);
    expect(dash.caps.some((c) => c.limit === 549)).toBe(true);
    expect(dash.rating).toBeLessThanOrEqual(549);
  });

  it("concurrent loads write at most one snapshot", async () => {
    await storeOld({ score: 799, modelVersion: "2026.11" });
    const svc = service();
    await Promise.all([svc.getDashboard(identity), svc.getDashboard(identity), svc.getRating(identity)]);
    expect(await snapshotCount()).toBe(2);
  });

  it("the hourly check catches up stored ratings without anyone opening the page", async () => {
    await storeOld({ score: 799, modelVersion: "2026.11" });
    const svc = service();
    const nightly = createRelyableNightly({
      service: {
        listEnabledOrganizationIds: async () => [ORG],
        recordNightly: async () => false, // today's nightly already written
        refreshStale: svc.refreshStale,
      },
    });
    expect(await nightly.run()).toEqual({ written: 0, failed: 0, refreshed: 1 });
    expect((await createRelyableSnapshotRepository().latest(ORG))?.modelVersion).toBe(MODEL_VERSION);
    expect(await nightly.run()).toEqual({ written: 0, failed: 0, refreshed: 0 });
  });
});
