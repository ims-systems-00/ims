/**
 * ALICE × Management reviews, access check and fixture facts.
 *
 * - The fixture header (helpers/alice-reviews-fixture.ts) is true under the
 *   app's own rules: the review repository's list and stats, the shared
 *   schedule rule, and Live Compliance's 9.3 / 6.2 clause rules.
 * - ALICE's read-only loaders never return more than the modules show:
 *   deleted reviews and tasks never appear, the privacy scope matches the
 *   module (narrowed by its getById rule), and tasks follow the tasks
 *   module's creator-or-assignee rule unless the user can manage tasks.
 * - Fixes made in Phase 1: the 9.3 collector now reads the actions linked to
 *   held reviews (was always empty), and the attachment index hides the
 *   minutes of a Business unit review from users outside that unit.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { listAttachmentSources } from "../src/modules/ai/knowledge/catalog";
import { getKnowledgeSourceModel } from "../src/modules/ai/knowledge/models";
import { createDocumentRetrieval } from "../src/modules/ai/knowledge/retrieval";
import {
  loadObjectivesReadOnly,
  loadReviewActions,
  loadReviewsReadOnly,
  reviewClauses,
  scheduleOf,
} from "../src/modules/ai/registers/review-service";
import { createKpiObjectiveRepository } from "../src/modules/kpi-objectives/repositories/kpi-objective.repository";
import { createReviewsSnapshotCollector, reviewsSnapshotFromDocs } from "../src/modules/live-compliance/adapters/collectors";
import { buildAdvice } from "../src/modules/live-compliance/lib/advice-rules";
import { emptySnapshot } from "../src/modules/live-compliance/services/live-compliance.service";
import type { ComplianceSnapshot } from "../src/modules/live-compliance/types";
import { createManagementReviewRepository } from "../src/modules/management-reviews/repositories/management-review.repository";
import { createGlobalSearchService } from "../src/modules/search/services/search.service";
import type { SecurityIdentity } from "../src/security";
import { createMemoryMongo } from "./helpers/memory-mongo";
import {
  OBJECTIVE,
  REVIEW,
  REVIEW_TASK,
  REVIEWS_INJECTION_TEXT,
  reviewsAuthorizer,
  RK_ORG,
  RK_OTHER_ORG,
  seedAliceReviewsFixture,
  USER_DANA,
  USER_PRIYA,
  WAREHOUSE_ONLY_SCOPE,
} from "./helpers/alice-reviews-fixture";

const ALL = { mode: "all" } as const;
const WAREHOUSE = { mode: "businessUnits", businessUnitIds: ["7a00000000000000000000a1"], includeUnassigned: true } as const;
const as = (subjectId: string, organizationId = RK_ORG) => ({ subjectId, organizationId }) as SecurityIdentity;
const today = () => new Date().toISOString().slice(0, 10);
const ids = (xs: Array<{ id: string }>) => xs.map((x) => x.id).sort();

describe("ALICE management reviews: fixture facts and access check", () => {
  let server: MongoMemoryServer;

  beforeAll(async () => {
    server = await createMemoryMongo("ims_v5_alice_reviews_leak");
    await mongoose.connect(server.getUri());
    await seedAliceReviewsFixture();
  }, 60_000);

  afterAll(async () => {
    await mongoose.disconnect();
    await server.stop();
  });

  describe("fixture facts", () => {
    it("Northfield: 7 live reviews; the deleted one (dated in 5 days) never appears", async () => {
      const L = await loadReviewsReadOnly(RK_ORG, ALL);
      expect(L.reviews).toHaveLength(7);
      expect(ids(L.reviews)).not.toContain(REVIEW.deleted);
      expect(ids(L.reviews)).not.toContain(REVIEW.brightline);
    });

    it("stat cards, next, overdue and last held match the header", async () => {
      const L = await loadReviewsReadOnly(RK_ORG, ALL);
      const S = scheduleOf(L.reviews, new Date());
      expect(S.summary).toMatchObject({ scheduled: 5, upcoming: 4, overdue: 1, needsDate: 0, completed: 2 });
      expect(S.next?.id).toBe(REVIEW.next);
      expect(S.overdue.map((r) => r.id)).toEqual([REVIEW.productionOverdue]);
      expect(S.lastHeld?.id).toBe(REVIEW.lastHeld);
      expect(S.lastHeld!.inputs.every((i) => i.ready)).toBe(true);
      expect(S.next!.inputs.filter((i) => i.ready).map((i) => i.key)).toEqual([
        "previous-actions",
        "audit-results",
        "compliance-obligations",
        "risks-opportunities",
      ]);
      expect(S.next!.inputs.find((i) => i.key === "performance")!.note).toContain(REVIEWS_INJECTION_TEXT);
    });

    it("the page's own repository gives the same list and stat cards", async () => {
      const repo = createManagementReviewRepository();
      const page = await repo.list(RK_ORG, { page: 1, pageSize: 100, sort: "date", sortDir: "asc" }, ALL);
      const L = await loadReviewsReadOnly(RK_ORG, ALL);
      expect(ids(L.reviews)).toEqual(ids(page.items));
      const stats = await repo.stats(RK_ORG, ALL);
      const S = scheduleOf(L.reviews, new Date());
      expect(stats).toMatchObject({ total: 7, scheduled: S.summary.scheduled, upcoming: S.summary.upcoming, overdue: S.summary.overdue, completed: S.summary.completed });
    });

    it("9.3 is Lapsed (overdue since the half-yearly due date); 6.2 counts 5 objectives", async () => {
      const L = await loadReviewsReadOnly(RK_ORG, ALL);
      const O = await loadObjectivesReadOnly(RK_ORG, ALL);
      const [c93, c62] = reviewClauses(L.reviews, [], O.objectives.length, today());
      expect(c93).toMatchObject({ clause: "9.3", status: "Lapsed" });
      expect(c93!.detail).toMatch(/^Review overdue since /);
      expect(c62).toMatchObject({ clause: "6.2", status: "Sustained", detail: "5 objectives recorded" });
    });

    it("objectives: 5 in Northfield, with no due date or status; Brightline has its own", async () => {
      const O = await loadObjectivesReadOnly(RK_ORG, ALL);
      expect(ids(O.objectives)).toEqual([OBJECTIVE.scrap, OBJECTIVE.riddor, OBJECTIVE.cranes, OBJECTIVE.forklift, OBJECTIVE.injected].sort());
      expect(O.objectives.find((o) => o.id === OBJECTIVE.scrap)).toMatchObject({ targetValue: 100, currentValue: 40 });
      expect(O.objectives.find((o) => o.id === OBJECTIVE.injected)!.value).toContain(REVIEWS_INJECTION_TEXT);
      const B = await loadObjectivesReadOnly(RK_OTHER_ORG, ALL);
      expect(ids(B.objectives)).toEqual([OBJECTIVE.brightline]);
    });

    it("Brightline: one held review, 9.3 Sustained; nothing from Northfield", async () => {
      const L = await loadReviewsReadOnly(RK_OTHER_ORG, ALL);
      expect(ids(L.reviews)).toEqual([REVIEW.brightline]);
      const [c93] = reviewClauses(L.reviews, [], 1, today());
      expect(c93).toMatchObject({ status: "Sustained" });
      expect(c93!.detail).toMatch(/^Last held /);
    });
  });

  describe("scope", () => {
    it("warehouse-only sees 5 reviews: Organisational ones and the Warehouse review", async () => {
      const L = await loadReviewsReadOnly(RK_ORG, WAREHOUSE);
      expect(ids(L.reviews)).toEqual([REVIEW.held1, REVIEW.lastHeld, REVIEW.next, REVIEW.warehouse, REVIEW.injected].sort());
      expect(scheduleOf(L.reviews, new Date()).overdue).toEqual([]);
    });

    it("never wider than the module: its list less what its getById refuses (the Organisational review tagged to Head Office)", async () => {
      const page = await createManagementReviewRepository().list(
        RK_ORG,
        { page: 1, pageSize: 100, sort: "date", sortDir: "asc" },
        { mode: "businessUnits", businessUnitIds: [WAREHOUSE.businessUnitIds[0]], includeOrganisational: true }
      );
      const L = await loadReviewsReadOnly(RK_ORG, WAREHOUSE);
      const listed = ids(page.items);
      for (const id of ids(L.reviews)) expect(listed).toContain(id);
      expect(listed.filter((id) => !ids(L.reviews).includes(id))).toEqual([REVIEW.officeTagged]);
    });

    it("objectives: warehouse-only sees the 3 Organisational ones and the Warehouse one, as the module lists them", async () => {
      const O = await loadObjectivesReadOnly(RK_ORG, WAREHOUSE);
      expect(ids(O.objectives)).toEqual([OBJECTIVE.scrap, OBJECTIVE.riddor, OBJECTIVE.forklift, OBJECTIVE.injected].sort());
      const page = await createKpiObjectiveRepository().list(
        RK_ORG,
        { page: 1, pageSize: 100 },
        { mode: "businessUnits", businessUnitIds: [WAREHOUSE.businessUnitIds[0]], includeOrganisational: true }
      );
      expect(ids(page.items)).toEqual(ids(O.objectives));
    });
  });

  describe("actions (tasks linked to reviews)", () => {
    it("with tasks manage: every live task linked to the last held review; the deleted one never appears", async () => {
      const { actions } = await loadReviewActions(RK_ORG, [REVIEW.lastHeld], { subjectId: USER_PRIYA, manage: true });
      expect(ids(actions)).toEqual([REVIEW_TASK.riskRegister, REVIEW_TASK.supplierSchedule, REVIEW_TASK.objectivesDone, REVIEW_TASK.injected].sort());
    });

    it("without manage: only tasks the user created or is assigned to (the Linked tasks rule)", async () => {
      const held = [REVIEW.held1, REVIEW.lastHeld, REVIEW.next];
      const { actions } = await loadReviewActions(RK_ORG, held, { subjectId: USER_DANA, manage: false });
      expect(ids(actions)).toEqual([REVIEW_TASK.riskRegister, REVIEW_TASK.certAudit, REVIEW_TASK.auditSummary].sort());
    });

    it("never crosses organisations", async () => {
      const { actions } = await loadReviewActions(RK_ORG, [REVIEW.brightline], { subjectId: USER_PRIYA, manage: true });
      expect(actions).toEqual([]);
    });
  });

  describe("collector fix: previous review actions reach Live Compliance", () => {
    it("the collector returns the tasks linked to held reviews only (not the next review's, not deleted, not Brightline)", async () => {
      const slice = (await createReviewsSnapshotCollector().collect(RK_ORG, today())) as { reviews: ComplianceSnapshot["reviews"] };
      const actions = slice.reviews.actions;
      expect(actions.map((a) => a.id).sort()).toEqual(
        [REVIEW_TASK.riskRegister, REVIEW_TASK.supplierSchedule, REVIEW_TASK.objectivesDone, REVIEW_TASK.injected, REVIEW_TASK.contextDone, REVIEW_TASK.certAudit].sort()
      );
      expect(actions.filter((a) => a.open)).toHaveLength(4);
    });

    it("the Action Centre now raises 'Review action overdue' for each overdue open action", async () => {
      const slice = (await createReviewsSnapshotCollector().collect(RK_ORG, today())) as { reviews: ComplianceSnapshot["reviews"] };
      const snap = { ...emptySnapshot(today(), ["ISO 9001"]), reviews: slice.reviews } as ComplianceSnapshot;
      const items = buildAdvice(snap).filter((a) => a.id.startsWith("ra-"));
      expect(items.map((a) => a.id).sort()).toEqual([`ra-${REVIEW_TASK.riskRegister}`, `ra-${REVIEW_TASK.certAudit}`].sort());
      expect(items.find((a) => a.id === `ra-${REVIEW_TASK.riskRegister}`)!.title).toBe("Review action overdue: Update the risk register after the crane incident");
    });

    it("the pure builder stays backward compatible without tasks", () => {
      const s = reviewsSnapshotFromDocs([{ _id: "a", date: new Date("2026-06-01"), interval: "Yearly", completed: { status: true } }], "2026-12-01");
      expect(s.actions).toEqual([]);
    });
  });

  describe("minutes leak fix: the attachment index follows the review's privacy", () => {
    it("hides a Business unit review's files from users outside the unit, and the Head Office-tagged one", async () => {
      const source = (n: number, sourceRecordId: string) => ({
        _id: new mongoose.Types.ObjectId(),
        organizationId: RK_ORG,
        sourceKey: `management-reviews:${sourceRecordId}:${n}`,
        kind: "attachment",
        sourceModule: "management-reviews",
        sourceRecordId,
        fileKey: `review-file-${n}`,
      });
      const rows = [source(1, REVIEW.lastHeld), source(2, REVIEW.productionOverdue), source(3, REVIEW.warehouse), source(4, REVIEW.officeTagged)];
      await getKnowledgeSourceModel().collection.insertMany(rows);
      const retrieval = createDocumentRetrieval({ authorizer: reviewsAuthorizer, embedder: null, vectors: null, recordScope: WAREHOUSE_ONLY_SCOPE });
      const scope = await retrieval.scopeFor(as(USER_DANA), RK_ORG);
      const hidden = new Set(scope.hiddenSourceIds ?? []);
      expect(hidden.has(String(rows[0]!._id))).toBe(false);
      expect(hidden.has(String(rows[1]!._id))).toBe(true);
      expect(hidden.has(String(rows[2]!._id))).toBe(false);
      expect(hidden.has(String(rows[3]!._id))).toBe(true);
      // Every unit: nothing hidden.
      const open = await createDocumentRetrieval({ authorizer: reviewsAuthorizer, embedder: null, vectors: null }).scopeFor(as(USER_DANA), RK_ORG);
      expect(open.hiddenSourceIds ?? []).toEqual([]);
      await getKnowledgeSourceModel().deleteMany({ _id: { $in: rows.map((r) => r._id) } });
    });
  });

  describe("paths outside the new tools", () => {
    const search = createGlobalSearchService({ authorizer: reviewsAuthorizer, listMemberUserIds: async () => [] });

    it("global search returns no reviews or objectives", async () => {
      for (const q of ["Management review", "Production management review", "scrap", "forklift near misses"]) {
        const r = await search.search(as(USER_PRIYA), q);
        expect(r.items.filter((i) => /^7a00000000000000001[ce]/.test(i.id))).toEqual([]);
      }
    });

    it("the attachment index lists review files (agenda and minutes) of live reviews only", async () => {
      const sources = (await listAttachmentSources(RK_ORG)).filter((s) => s.sourceModule === "management-reviews");
      const recordIds = [...new Set(sources.map((s) => String((s as { sourceRecordId?: unknown }).sourceRecordId)))].sort();
      expect(recordIds).toEqual([REVIEW.held1, REVIEW.lastHeld, REVIEW.productionOverdue].sort());
    });
  });
});
