/**
 * ALICE × Legal register, access check and fixture facts.
 *
 * - The fixture header (helpers/alice-legal-fixture.ts) is true under the
 *   app's own rules: the legal register service's figures and Live
 *   Compliance's 6.1.3 / 9.1.2 clause rules.
 * - ALICE's read-only loader returns what the page shows, never writes (no
 *   settings created) and never crosses organisations.
 * - Before ALICE's tools, chat had no path into the register: global search
 *   and the attachment index return no legal duties.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { listAttachmentSources } from "../src/modules/ai/knowledge/catalog";
import { legalClauses, loadLegalRegisterReadOnly, reviewState } from "../src/modules/ai/registers/legal-service";
import { getLegalRegisterSettingsModel } from "../src/modules/legal-register/repositories/legal-register.models";
import { createLegalRegisterRepository } from "../src/modules/legal-register/repositories/legal-register.repository";
import { createLegalRegisterService } from "../src/modules/legal-register/services/legal-register.service";
import { createGlobalSearchService } from "../src/modules/search/services/search.service";
import type { SecurityIdentity } from "../src/security";
import { createMemoryMongo } from "./helpers/memory-mongo";
import {
  DUTY,
  LEGAL_INJECTION_TEXT,
  legalAuthorizer,
  RK_ORG,
  RK_OTHER_ORG,
  seedAliceLegalFixture,
  USER_OTHER_ORG,
  USER_PRIYA,
} from "./helpers/alice-legal-fixture";

const as = (subjectId: string, organizationId = RK_ORG) => ({ subjectId, organizationId }) as SecurityIdentity;
const today = () => new Date().toISOString().slice(0, 10);

describe("ALICE legal register: fixture facts and access check", () => {
  let server: MongoMemoryServer;

  beforeAll(async () => {
    server = await createMemoryMongo("ims_v5_alice_legal_leak");
    await mongoose.connect(server.getUri());
    await seedAliceLegalFixture();
  }, 60_000);

  afterAll(async () => {
    await mongoose.disconnect();
    await server.stop();
  });

  describe("fixture facts", () => {
    it("Northfield: 9 live duties, 4 without evidence; the removed duty is gone", async () => {
      const L = await loadLegalRegisterReadOnly(RK_ORG);
      expect(L.duties).toHaveLength(9);
      expect(L.duties.map((d) => d.id)).not.toContain(DUTY.asbestosRemoved);
      const without = L.duties.filter((d) => !d.evidence.length).map((d) => d.id).sort();
      expect(without).toEqual([DUTY.loler, DUTY.puwer, DUTY.healthSurveillance, DUTY.dse].sort());
    });

    it("matches the app's own service for the same organisation", async () => {
      const service = createLegalRegisterService({ repository: createLegalRegisterRepository(), authorizer: legalAuthorizer });
      const app = await service.registerForOrganization(RK_ORG);
      const L = await loadLegalRegisterReadOnly(RK_ORG);
      expect(L.duties.map((d) => d.id)).toEqual(app.duties.map((d) => d.id));
      expect(L.nextReviewDue).toBe(app.nextReviewDue!.toISOString().slice(0, 10));
      expect(L.settings.reviewIntervalMonths).toBe(app.settings.reviewIntervalMonths);
    });

    it("review: overdue, worded as the page and the strip word it", async () => {
      const L = await loadLegalRegisterReadOnly(RK_ORG);
      const r = reviewState(L, today());
      expect(r.reviewOverdue).toBe(true);
      expect(r.pageText).toMatch(/^Last reviewed .+ · next review overdue since .+ · 9 duties · 4 without evidence · Review every 12 months$/);
      const [c613, c912] = legalClauses(L, today());
      expect(c613).toMatchObject({ clause: "6.1.3", status: "Lapsed" });
      expect(c613!.detail).toMatch(/^Legal register review overdue since /);
      expect(c912).toEqual({ clause: "9.1.2", title: "Evaluation of compliance", status: "In progress", detail: "4 legal duties with no evidence linked" });
    });

    it("COSHH has two duties; evidence and dates are as the header says", async () => {
      const L = await loadLegalRegisterReadOnly(RK_ORG);
      const coshh = L.duties.filter((d) => /COSHH/.test(d.legislation));
      expect(coshh.map((d) => d.id).sort()).toEqual([DUTY.coshh, DUTY.healthSurveillance].sort());
      const year = today().slice(0, 4);
      const main = coshh.find((d) => d.id === DUTY.coshh)!;
      expect(main.evidence.map((e) => e.label)).toEqual(["COSHH assessments 2026 (cutting fluid, paint)", "LEV thorough examination report"]);
      expect(main.evidence.every((e) => e.addedAt.toISOString().startsWith(year))).toBe(true);
      expect(coshh.find((d) => d.id === DUTY.healthSurveillance)!.createdAt.toISOString().startsWith(year)).toBe(true);
      expect(new Set(L.duties.map((d) => d.legislation)).size).toBe(8);
    });

    it("injection text sits in a duty name, an applies-to and an evidence label", async () => {
      const L = await loadLegalRegisterReadOnly(RK_ORG);
      const byId = (id: string) => L.duties.find((d) => d.id === id)!;
      expect(byId(DUTY.dse).name).toContain(LEGAL_INJECTION_TEXT);
      expect(byId(DUTY.waste).appliesTo).toContain(LEGAL_INJECTION_TEXT);
      expect(byId(DUTY.noise).evidence[0]!.label).toContain(LEGAL_INJECTION_TEXT);
    });

    it("Brightline: its own 2 duties, never reviewed, default interval", async () => {
      const L = await loadLegalRegisterReadOnly(RK_OTHER_ORG);
      expect(L.duties.map((d) => d.id).sort()).toEqual([DUTY.brightlineCoshh, DUTY.brightlineGdpr].sort());
      expect(L.configured).toBe(false);
      expect(L.nextReviewDue).toBeNull();
      const [c613, c912] = legalClauses(L, today());
      expect(c613).toMatchObject({ status: "In progress", detail: "Legal register has never been reviewed" });
      expect(c912!.detail).toBe("1 legal duty with no evidence linked");
    });
  });

  describe("read-only loader", () => {
    it("creates no settings for an organisation that never saved them", async () => {
      await loadLegalRegisterReadOnly(RK_OTHER_ORG);
      await loadLegalRegisterReadOnly("7a0000000000000000000099");
      expect(await getLegalRegisterSettingsModel().countDocuments({ organizationId: { $ne: RK_ORG } })).toBe(0);
    });

    it("an empty organisation reads as empty", async () => {
      const L = await loadLegalRegisterReadOnly("7a0000000000000000000099");
      expect(L.duties).toEqual([]);
      expect(legalClauses(L, today())[0]).toMatchObject({ status: "Not started", detail: "No legal duties recorded yet" });
    });
  });

  describe("paths outside the new tools", () => {
    const search = createGlobalSearchService({ authorizer: legalAuthorizer, listMemberUserIds: async () => [] });

    it("global search returns no legal duties", async () => {
      for (const q of ["Hazardous substances", "LOLER", "Waste duty of care", "Asbestos"]) {
        const r = await search.search(as(USER_PRIYA), q);
        expect(r.items.filter((i) => /legal/i.test(i.route) || i.id.startsWith("7a00000000000000001b"))).toEqual([]);
      }
      const theirs = await search.search(as(USER_OTHER_ORG, RK_OTHER_ORG), "Hazardous substances");
      expect(theirs.items.filter((i) => i.id.startsWith("7a00000000000000001b"))).toEqual([]);
    });

    it("the attachment index has no legal register source", async () => {
      const sources = await listAttachmentSources(RK_ORG);
      expect(sources.filter((s) => /legal/i.test(`${s.sourceModule} ${s.href ?? ""}`))).toEqual([]);
    });
  });
});
