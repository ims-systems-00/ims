/**
 * ALICE must never show a risk or incident from a unit the user cannot see
 * in the app (Head of Service / Basic / External are limited to their units).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { createAiContextAdapter } from "../src/modules/ai/adapters/context.adapter";
import type { RegisterScopePort } from "../src/modules/ai/registers/scope";
import { getIncidentModel } from "../src/modules/incidents/repositories/incident.model";
import { getRiskModel } from "../src/modules/risks/repositories/risk.model";
import type { Authorizer, SecurityIdentity } from "../src/security";
import { createMemoryMongo } from "./helpers/memory-mongo";

const ORG = "6a0000000000000000000001";
const UNIT_A = "6a00000000000000000000aa";
const UNIT_B = "6a00000000000000000000bb";
const VIEWER = "auth0|unit-a-viewer";

const RISK_A = "6a0000000000000000000a01";
const RISK_B = "6a0000000000000000000b01";
const RISK_NONE = "6a0000000000000000000c01";
const INC_A = "6a0000000000000000000a02";
const INC_B = "6a0000000000000000000b02";
const INC_A_RESOLVED = "6a0000000000000000000a03";

const viewer = { subjectId: VIEWER, organizationId: ORG } as SecurityIdentity;
const allowAll = { allow: async () => true } as unknown as Authorizer;
const noSearch = { search: async () => ({ items: [] }) } as never;

const unitAOnly: RegisterScopePort = {
  resolveScope: async () => ({
    mode: "businessUnits",
    businessUnitIds: [UNIT_A],
    includeUnassigned: true,
  }),
};
const broken: RegisterScopePort = {
  resolveScope: async () => {
    throw new Error("fga down");
  },
};

const oid = (id: string) => new mongoose.Types.ObjectId(id);
const score = (l: number, c: number) => ({ likelihood: l, consequence: c, total: l * c });

function risk(id: string, ref: string, unit: string | null, l: number) {
  return {
    _id: oid(id),
    organizationId: ORG,
    reference: ref,
    title: `Risk ${ref}`,
    description: "",
    businessUnitId: unit,
    initialScore: score(l, 5),
    currentScore: score(l, 5),
    mitigated: { status: false },
    accepted: { status: false },
    escalated: { status: true },
    raisedOn: new Date("2026-06-01"),
    deletedAt: null,
    createdAt: new Date("2026-06-01"),
    updatedAt: new Date("2026-06-01"),
  };
}

function incident(id: string, ref: string, unit: string, resolved = false) {
  return {
    _id: oid(id),
    organizationId: ORG,
    reference: ref,
    title: `Incident ${ref}`,
    description: "",
    businessUnitId: unit,
    priority: "P1",
    resolved: { status: resolved },
    escalated: { status: false },
    deletedAt: null,
    createdAt: new Date("2026-06-01"),
    updatedAt: new Date("2026-06-01"),
  };
}

describe("ALICE risk and incident reads respect the user's units", () => {
  let server: MongoMemoryServer;

  beforeAll(async () => {
    server = await createMemoryMongo("ims_v5_alice_registers_leak");
    await mongoose.connect(server.getUri());
    await getRiskModel().collection.insertMany([
      risk(RISK_A, "RK-001", UNIT_A, 2),
      risk(RISK_B, "RK-002", UNIT_B, 5),
      risk(RISK_NONE, "RK-003", null, 3),
    ]);
    await getIncidentModel().collection.insertMany([
      incident(INC_A, "INC-001", UNIT_A),
      incident(INC_B, "INC-002", UNIT_B),
      incident(INC_A_RESOLVED, "INC-003", UNIT_A, true),
    ]);
  }, 60_000);

  afterAll(async () => {
    await mongoose.disconnect();
    try {
      await server.stop({ doCleanup: true, force: true });
    } catch {
      /* ignore */
    }
  });

  const scoped = (recordScope?: RegisterScopePort) =>
    createAiContextAdapter({
      authorizer: allowAll,
      search: noSearch,
      ...(recordScope ? { recordScope } : {}),
    });
  const base = { organizationId: ORG, identity: viewer };
  const ids = (cards: Array<{ id: string }>) => cards.map((c) => c.id);

  it("record cards: own unit and unassigned yes, other unit no", async () => {
    const a = scoped(unitAOnly);
    expect(await a.getRecordCard({ ...base, module: "risks", id: RISK_A })).not.toBeNull();
    expect(await a.getRecordCard({ ...base, module: "risks", id: RISK_NONE })).not.toBeNull();
    expect(await a.getRecordCard({ ...base, module: "risks", id: RISK_B })).toBeNull();
    expect(await a.getRecordCard({ ...base, module: "incidents", id: INC_B })).toBeNull();
    expect(await a.getRecordCard({ ...base, module: "incidents", id: INC_A })).not.toBeNull();
  });

  it("lists: every sort path stays inside the scope", async () => {
    const a = scoped(unitAOnly);
    for (const sortBy of ["score", "raisedOn", "updatedAt"] as const) {
      const risks = ids(
        await a.listOpenByModule({ ...base, module: "risks", filters: { sortBy } })
      );
      expect(risks).not.toContain(RISK_B);
      expect(risks).toContain(RISK_A);
    }
    // Asking for unit B by name cannot widen the scope.
    const forced = await a.listOpenByModule({
      ...base,
      module: "incidents",
      filters: { businessUnitIds: [UNIT_B] },
    });
    expect(forced).toEqual([]);
  });

  it("open incidents exclude resolved ones", async () => {
    const all = ids(await scoped().listOpenByModule({ ...base, module: "incidents" }));
    expect(all).toContain(INC_A);
    expect(all).toContain(INC_B);
    expect(all).not.toContain(INC_A_RESOLVED);
    const a = ids(await scoped(unitAOnly).listOpenByModule({ ...base, module: "incidents" }));
    expect(a).toEqual([INC_A]);
  });

  it("analytics never count or show another unit's risks", async () => {
    const a = scoped(unitAOnly);
    const highest = await a.analyticsRisks!({ ...base, metric: "highest_score", limit: 10 });
    expect(ids(highest.cards)).not.toContain(RISK_B);
    for (const metric of ["oldest_raised", "newest_raised"] as const) {
      const r = await a.analyticsRisks!({ ...base, metric, limit: 10 });
      expect(ids(r.cards)).not.toContain(RISK_B);
    }
    const counts = await a.analyticsRisks!({ ...base, metric: "counts_by_status" });
    expect(JSON.stringify(counts.meta)).not.toMatch(/"total":\s*3\b/);
    const unscoped = await scoped().analyticsRisks!({ ...base, metric: "counts_by_status" });
    expect(JSON.stringify(counts.meta)).not.toEqual(JSON.stringify(unscoped.meta));
  });

  it("org health leaves out other units", async () => {
    const everyone = await scoped().analyticsOrgHealth!({ ...base, limit: 20 });
    expect(JSON.stringify(everyone)).toContain("RK-002");
    expect(JSON.stringify(everyone)).toContain("INC-002");
    const health = await scoped(unitAOnly).analyticsOrgHealth!({ ...base, limit: 20 });
    const shown = ids(health.cards);
    expect(shown).not.toContain(RISK_B);
    expect(shown).not.toContain(INC_B);
    expect(JSON.stringify(health)).not.toContain("RK-002");
    expect(JSON.stringify(health)).not.toContain("INC-002");
  });

  it("fails closed when the scope cannot be resolved", async () => {
    const b = scoped(broken);
    expect(await b.listOpenByModule({ ...base, module: "risks" })).toEqual([]);
    expect(await b.getRecordCard({ ...base, module: "incidents", id: INC_A })).toBeNull();
  });
});
