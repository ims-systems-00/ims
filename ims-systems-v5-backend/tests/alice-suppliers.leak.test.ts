/**
 * ALICE × Suppliers, access check and fixture facts.
 *
 * - The fixture header (helpers/alice-supplier-fixture.ts) is true under the
 *   ASL's own rules (collectIssues, applyStandingRules, the hub's readiness).
 * - The paths that reach supplier data outside the new tools are safe and
 *   point at the ASL: global search (suppliers read, no unit scope, no
 *   legacy SUP- records) and the knowledge attachment index (ASL files not
 *   already in the document library; never the legacy register).
 * - Nothing crosses between organisations; soft-deleted suppliers never show.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { listAttachmentSources } from "../src/modules/ai/knowledge/catalog";
import { issueWord, supplierSettingsOf } from "../src/modules/ai/registers/supplier-service";
import { createGlobalSearchService } from "../src/modules/search/services/search.service";
import { aslReadinessRows, buildAslOverview } from "../src/modules/supplier/lib/asl-overview";
import { applyStandingRules, collectIssues, startOfToday, weightedScore } from "../src/modules/supplier/lib/asl-rules";
import { createAslSupplierRepository } from "../src/modules/supplier/repositories/asl-supplier.repository";
import type { AslSupplier } from "../src/modules/supplier/types";
import type { SecurityIdentity } from "../src/security";
import { createMemoryMongo } from "./helpers/memory-mongo";
import {
  RK_ORG,
  RK_OTHER_ORG,
  seedAliceSupplierFixture,
  supplierAuthorizer,
  SUPPLIER_REF,
  USER_OTHER_ORG,
  USER_PRIYA,
  USER_TOM,
} from "./helpers/alice-supplier-fixture";

const as = (subjectId: string, organizationId = RK_ORG) => ({ subjectId, organizationId }) as SecurityIdentity;

describe("ALICE suppliers: fixture facts and access check", () => {
  let server: MongoMemoryServer;
  let ours: AslSupplier[];
  let settings: Awaited<ReturnType<typeof supplierSettingsOf>>;
  const today = startOfToday();
  const byRef = (ref: string) => ours.find((s) => s.reference === ref)!;
  const words = (ref: string) => [...new Set(collectIssues(byRef(ref), settings, today).map(issueWord))].sort();
  const ruled = (ref: string) => applyStandingRules(byRef(ref), settings, "System", today).supplier.status;

  beforeAll(async () => {
    server = await createMemoryMongo("ims_v5_alice_suppliers_leak");
    await mongoose.connect(server.getUri());
    await seedAliceSupplierFixture();
    ours = await createAslSupplierRepository().listAllInOrg(RK_ORG);
    settings = await supplierSettingsOf(RK_ORG);
  }, 60_000);

  afterAll(async () => {
    await mongoose.disconnect();
    await server.stop();
  });

  describe("fixture facts (the app's rules)", () => {
    it("has our 14 suppliers (4 from the inventory fixture), with the soft-deleted one left out", () => {
      expect(ours).toHaveLength(14);
      expect(ours.map((s) => s.reference)).not.toContain(SUPPLIER_REF.ghost);
      expect(ours.every((s) => s.organizationId === RK_ORG)).toBe(true);
      expect(settings).toMatchObject({ lead: 30, follow: 7, esc: 14, configured: true });
    });

    it("gives each planted supplier the issues the header lists", () => {
      expect(words(SUPPLIER_REF.castle)).toEqual([]);
      expect(words(SUPPLIER_REF.brightwater)).toEqual(["doc_expired", "low_score"]);
      expect(words(SUPPLIER_REF.northgate)).toEqual(["doc_expiring"]);
      expect(words(SUPPLIER_REF.fastline)).toEqual(["doc_missing", "eval_overdue"]);
      expect(words(SUPPLIER_REF.payroll)).toEqual(["doc_expired", "doc_missing"]);
      expect(words(SUPPLIER_REF.kestrel)).toEqual(["never_evaluated"]);
      expect(words(SUPPLIER_REF.apex)).toEqual([]);
      expect(words(SUPPLIER_REF.harbour)).toEqual(["low_score"]);
      expect(words(SUPPLIER_REF.oldMill)).toEqual([]);
      expect(words(SUPPLIER_REF.sentinel)).toEqual(["eval_due_soon", "reqs_not_recorded"]);
      // The inventory fixture's labs and Albion.
      expect(words("SUP-001")).toEqual(["doc_missing", "never_evaluated", "reqs_not_recorded"]);
      expect(words("SUP-002")).toEqual(["doc_expired", "doc_missing", "never_evaluated", "reqs_not_recorded"]);
      expect(words("SUP-003")).toEqual(["doc_missing"]);
      expect(words("SUP-004")).toEqual(["doc_missing", "never_evaluated", "reqs_not_recorded"]);
    });

    it("pins the status the standing rules give (stored Approved → Conditional until the record is opened)", () => {
      expect(ruled(SUPPLIER_REF.fastline)).toBe("Conditional");
      expect(byRef(SUPPLIER_REF.fastline).status).toBe("Approved");
      for (const ref of ["SUP-001", "SUP-002", "SUP-004"]) expect(ruled(ref)).toBe("Conditional");
      expect(ruled(SUPPLIER_REF.castle)).toBe("Approved");
      expect(ruled(SUPPLIER_REF.brightwater)).toBe("Conditional");
      expect(ruled(SUPPLIER_REF.harbour)).toBe("Suspended");
      expect(ruled("SUP-003")).toBe("Prospective");
    });

    it("stores evaluation scores that equal the app's weighted score", () => {
      for (const s of ours) {
        for (const e of s.evals) expect(weightedScore(e.scores, settings.criteria)).toBe(e.score);
      }
    });

    it("gives the hub's readiness: 3 Pass, 6 Gap, with the suppliers behind each gap", () => {
      const rows = aslReadinessRows(ours, settings, today);
      const failing = (i: number) => rows[i]!.failing.map((id) => ours.find((s) => s.id === id)!.reference).sort();
      expect(rows.map((r) => r.pass)).toEqual([true, false, true, false, true, false, false, false, false]);
      expect(failing(1)).toEqual([SUPPLIER_REF.sentinel]);
      expect(failing(3)).toEqual(["SUP-001", "SUP-002", "SUP-004", SUPPLIER_REF.fastline].sort());
      expect(failing(5)).toEqual(["SUP-001", "SUP-002", "SUP-004", SUPPLIER_REF.sentinel].sort());
      expect(failing(6)).toEqual(["SUP-004"]);
      expect(failing(7)).toEqual([SUPPLIER_REF.payroll]);
      expect(failing(8)).toEqual(["SUP-002", SUPPLIER_REF.northgate].sort());
      // The hub's overview gives the same rows, without the ids.
      const overview = buildAslOverview(ours, settings, today);
      expect(overview.readiness).toEqual(rows.map(({ failing: _f, ...r }) => r));
      expect(overview.totals).toMatchObject({ live: 13, critical: 3, approved: 8, conditional: 2, docsExpired: 3, docsSoon: 1, evaluationsOverdue: 5 });
    });
  });

  describe("access check: paths outside the new tools", () => {
    const search = createGlobalSearchService({ authorizer: supplierAuthorizer, listMemberUserIds: async () => [] });
    const suppliersIn = (r: Awaited<ReturnType<typeof search.search>>) => r.items.filter((i) => i.type === "Supplier");

    it("global search finds ASL suppliers in the user's organisation, linked to the hub", async () => {
      const found = suppliersIn(await search.search(as(USER_PRIYA), "Castle Steel"));
      expect(found).toHaveLength(1);
      expect(found[0]).toMatchObject({ subtitle: SUPPLIER_REF.castle, title: "Castle Steel Stockholders" });
      expect(found[0]!.route).toMatch(/^\/suppliers\?supplier=7a000000000000000010/);
      const theirs = suppliersIn(await search.search(as(USER_OTHER_ORG, RK_OTHER_ORG), "Castle Steel"));
      expect(theirs).toHaveLength(1);
      expect(theirs[0]!.id).not.toBe(found[0]!.id);
    });

    it("global search never returns the legacy SUP- register, soft-deleted suppliers, or anything to Tom", async () => {
      expect(suppliersIn(await search.search(as(USER_PRIYA), "Legacy Supplies"))).toEqual([]);
      expect(suppliersIn(await search.search(as(USER_PRIYA), "SUP-900"))).toEqual([]);
      expect(suppliersIn(await search.search(as(USER_PRIYA), "Ghost Metals"))).toEqual([]);
      expect(suppliersIn(await search.search(as(USER_TOM), "Castle Steel"))).toEqual([]);
    });

    it("the attachment index reads ASL files once (library copies skipped) and never the legacy register", async () => {
      const sources = await listAttachmentSources(RK_ORG, ["suppliers"]);
      expect(sources.map((s) => s.fileName)).toEqual(["RAMS-NG-2026.pdf"]);
      expect(sources[0]).toMatchObject({
        sourceModule: "suppliers",
        reference: SUPPLIER_REF.northgate,
        parentLabel: `Supplier ${SUPPLIER_REF.northgate} Northgate Scaffolding`,
      });
      expect(sources[0]!.href).toMatch(/^\/suppliers\?supplier=.+&tab=documents$/);
      expect(JSON.stringify(sources)).not.toContain("legacy");
      expect(await listAttachmentSources(RK_OTHER_ORG, ["suppliers"])).toEqual([]);
    });
  });
});
