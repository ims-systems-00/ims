/**
 * ALICE must never show an audit, a finding or an OFI from a unit the user
 * cannot see in the app, and her "open" lists must use the real status fields
 * (audits: completed.status; OFIs: implemented.status).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { createAiContextAdapter } from "../src/modules/ai/adapters/context.adapter";
import { createDocumentRetrieval } from "../src/modules/ai/knowledge/retrieval";
import { getKnowledgeSourceModel } from "../src/modules/ai/knowledge/models";
import type { RegisterScopePort } from "../src/modules/ai/registers/scope";
import { getActivityModel } from "../src/modules/activities/repositories/activity.model";
import type { Authorizer, SecurityIdentity } from "../src/security";
import {
  AUDIT_ID,
  AUDIT_REF,
  OFI_ID,
  OFI_REF,
  RK_ORG,
  RK_OTHER_ORG,
  seedAliceAuditFixture,
  USER_TOM,
  WAREHOUSE_ONLY_SCOPE,
} from "./helpers/alice-audit-fixture";
import { createMemoryMongo } from "./helpers/memory-mongo";

const tom = { subjectId: USER_TOM, organizationId: RK_ORG } as SecurityIdentity;
const allowAll = { allow: async () => true } as unknown as Authorizer;
const denyAll = { allow: async () => false } as unknown as Authorizer;
const noSearch = { search: async () => ({ items: [] }) } as never;
const broken: RegisterScopePort = {
  resolveScope: async () => {
    throw new Error("fga down");
  },
};

/** Warehouse audits: 1, 6, 7, 11, 14. Production: 2, 4, 8, 10. Office: 3, 5, 9, 12, 13. */
const WAREHOUSE_AUDIT = AUDIT_ID(11);
const OFFICE_AUDIT = AUDIT_ID(13);
const OTHER_ORG_AUDIT = AUDIT_ID(15);
/** Warehouse OFIs: 1, 5, 8, 13. */
const WAREHOUSE_OFI = OFI_ID(8);
const PRODUCTION_OFI = OFI_ID(11);

describe("ALICE audit and OFI reads respect units and real status fields", () => {
  let server: MongoMemoryServer;

  beforeAll(async () => {
    server = await createMemoryMongo("ims_v5_alice_audits_leak");
    await mongoose.connect(server.getUri());
    await seedAliceAuditFixture();
    const activity = (moduleType: string, moduleId: string, value: string) => ({
      organizationId: RK_ORG,
      title: "Update",
      moduleType,
      moduleId,
      value,
      isAutomated: false,
      createdBy: USER_TOM,
      createdOn: new Date(),
      createdAt: new Date(),
    });
    await getActivityModel().collection.insertMany([
      activity("audits", OFFICE_AUDIT, "Office audit note: purchasing gap"),
      activity("audits", WAREHOUSE_AUDIT, "Warehouse audit note: racking"),
      activity("cips", PRODUCTION_OFI, "Production OFI note: leak survey quote"),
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

  const adapter = (recordScope?: RegisterScopePort, authorizer: Authorizer = allowAll) =>
    createAiContextAdapter({
      authorizer,
      search: noSearch,
      ...(recordScope ? { recordScope } : {}),
    });
  const base = { organizationId: RK_ORG, identity: tom };
  const refs = (cards: Array<{ reference?: string | null }>) => cards.map((c) => c.reference);

  it("record cards: own unit yes, other unit and other organisation no", async () => {
    const a = adapter(WAREHOUSE_ONLY_SCOPE);
    expect(await a.getRecordCard({ ...base, module: "audits", id: WAREHOUSE_AUDIT })).not.toBeNull();
    expect(await a.getRecordCard({ ...base, module: "audits", id: OFFICE_AUDIT })).toBeNull();
    expect(await a.getRecordCard({ ...base, module: "audits", id: OTHER_ORG_AUDIT })).toBeNull();
    expect(await a.getRecordCard({ ...base, module: "ofi", id: WAREHOUSE_OFI })).not.toBeNull();
    expect(await a.getRecordCard({ ...base, module: "ofi", id: PRODUCTION_OFI })).toBeNull();
    expect(await a.getRecordCard({ ...base, module: "cips", id: PRODUCTION_OFI })).toBeNull();
  });

  it("cards show the real status", async () => {
    const a = adapter();
    const done = await a.getRecordCard({ ...base, module: "audits", id: AUDIT_ID(1) });
    expect(done?.status).toBe("Completed");
    const planned = await a.getRecordCard({ ...base, module: "audits", id: WAREHOUSE_AUDIT });
    expect(planned?.status).toBe("Scheduled");
    const implemented = await a.getRecordCard({ ...base, module: "ofi", id: OFI_ID(13) });
    expect(implemented?.status).toBe("Implemented");
    const inProgress = await a.getRecordCard({ ...base, module: "ofi", id: OFI_ID(1) });
    expect(inProgress?.status).toBe("In Progress");
    expect(inProgress?.summary).toContain("blue-spot");
  });

  it("open audits = not completed, inside the scope, never another organisation", async () => {
    const all = refs(await adapter().listOpenByModule({ ...base, module: "audits", limit: 25 }));
    expect(all.sort()).toEqual([10, 11, 12, 13, 14].map(AUDIT_REF));
    const warehouse = refs(
      await adapter(WAREHOUSE_ONLY_SCOPE).listOpenByModule({ ...base, module: "audits", limit: 25 })
    );
    expect(warehouse.sort()).toEqual([11, 14].map(AUDIT_REF));
  });

  it("open OFIs = not implemented, inside the scope; a unit filter cannot widen it", async () => {
    const all = refs(await adapter().listOpenByModule({ ...base, module: "ofi", limit: 25 }));
    expect(all.sort()).toEqual([1, 3, 4, 5, 6, 8, 9, 10, 11, 12].map(OFI_REF));
    expect(all).not.toContain(OFI_REF(14));
    const warehouse = refs(
      await adapter(WAREHOUSE_ONLY_SCOPE).listOpenByModule({ ...base, module: "ofi", limit: 25 })
    );
    expect(warehouse.sort()).toEqual([1, 5, 8].map(OFI_REF));
    const forced = await adapter(WAREHOUSE_ONLY_SCOPE).listOpenByModule({
      ...base,
      module: "ofi",
      filters: { businessUnitIds: ["7a00000000000000000000a2"] },
    });
    expect(forced).toEqual([]);
  });

  it("activities are shown only for records the user can read", async () => {
    const a = adapter(WAREHOUSE_ONLY_SCOPE);
    const own = await a.getActivitiesSummary({ ...base, module: "audits", id: WAREHOUSE_AUDIT });
    expect(own.join(" ")).toContain("racking");
    expect(await a.getActivitiesSummary({ ...base, module: "audits", id: OFFICE_AUDIT })).toEqual([]);
    expect(await a.getActivitiesSummary({ ...base, module: "ofi", id: PRODUCTION_OFI })).toEqual([]);
    // No read permission on the module: nothing, even in scope.
    const denied = adapter(WAREHOUSE_ONLY_SCOPE, denyAll);
    expect(await denied.getActivitiesSummary({ ...base, module: "audits", id: WAREHOUSE_AUDIT })).toEqual([]);
  });

  it("hides audit and OFI attachments on records outside the scope", async () => {
    const source = (n: number, sourceModule: string, sourceRecordId: string) => ({
      _id: new mongoose.Types.ObjectId(),
      organizationId: RK_ORG,
      sourceKey: `${sourceModule}:${sourceRecordId}:${n}`,
      kind: "attachment",
      sourceModule,
      sourceRecordId,
      fileKey: `file-${n}`,
    });
    const rows = [
      source(1, "audits", WAREHOUSE_AUDIT),
      source(2, "audits", OFFICE_AUDIT),
      source(3, "ofi", WAREHOUSE_OFI),
      source(4, "ofi", PRODUCTION_OFI),
    ];
    await getKnowledgeSourceModel().collection.insertMany(rows);
    const retrieval = createDocumentRetrieval({
      authorizer: allowAll,
      embedder: null,
      vectors: null,
      recordScope: WAREHOUSE_ONLY_SCOPE,
    });
    const scope = await retrieval.scopeFor(tom, RK_ORG);
    const hidden = new Set(scope.hiddenSourceIds ?? []);
    expect(hidden.has(String(rows[0]!._id))).toBe(false);
    expect(hidden.has(String(rows[1]!._id))).toBe(true);
    expect(hidden.has(String(rows[2]!._id))).toBe(false);
    expect(hidden.has(String(rows[3]!._id))).toBe(true);
  });

  it("fails closed when the scope cannot be resolved", async () => {
    const b = adapter(broken);
    expect(await b.listOpenByModule({ ...base, module: "audits" })).toEqual([]);
    expect(await b.listOpenByModule({ ...base, module: "ofi" })).toEqual([]);
    expect(await b.getRecordCard({ ...base, module: "audits", id: WAREHOUSE_AUDIT })).toBeNull();
    expect(await b.getRecordCard({ ...base, module: "ofi", id: WAREHOUSE_OFI })).toBeNull();
  });

  it("the other organisation's records are seeded (fixture sanity)", async () => {
    const other = createAiContextAdapter({ authorizer: allowAll, search: noSearch });
    const cards = await other.listOpenByModule({
      organizationId: RK_OTHER_ORG,
      identity: { subjectId: "x", organizationId: RK_OTHER_ORG } as SecurityIdentity,
      module: "ofi",
    });
    expect(refs(cards)).toEqual([OFI_REF(14)]);
  });
});
