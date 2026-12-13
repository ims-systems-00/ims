import type { Authorizer, SecurityIdentity } from "../../../security";
import type { AuditService } from "../../audits";
import type { IncidentService } from "../../incidents";
import type { ManagementReviewService } from "../../management-reviews";
import type { OfiService } from "../../ofi";
import type { RiskService } from "../../risks";
import type { TaskService } from "../../tasks";
import type { NavFacts, NavFactsProviders } from "../ports";
import { endOfUtcDay, startOfUtcDay } from "./dates";
import { createDocumentFacts } from "./document-facts";
import { createTrainingFacts } from "./training-facts";

type Identity = SecurityIdentity;

export type NavFactsSources = {
  authorizer: Authorizer;
  risks: Pick<RiskService, "navFacts">;
  incidents: Pick<IncidentService, "navFacts">;
  audits: Pick<AuditService, "navFacts">;
  managementReviews: Pick<ManagementReviewService, "navFacts">;
  ofi: Pick<OfiService, "stats">;
  tasks: Pick<TaskService, "list">;
  inventory: { navFacts(identity: Identity): Promise<NavFacts["inventory"]> };
  tender: {
    overview(identity: Identity): Promise<{
      open: number;
      dueSoon: number;
      dueNow: number;
      questions: number;
      approved: number;
      awaitingSignoff?: number;
      accepted: number;
    }>;
  };
  suppliers: {
    overview(identity: Identity): Promise<{
      totals: {
        live: number;
        approved: number;
        docsExpired: number;
        docsSoon: number;
        docsMissing: number;
        evaluationsOverdue: number;
      };
    }>;
  };
  liveCompliance: {
    health(identity: Identity): Promise<{
      standards: Array<{ standard: string; sustained: number; total: number }>;
      clauses: Array<{ clause: string; status: string }>;
    }>;
  };
};

export function createNavFactsProviders(src: NavFactsSources): NavFactsProviders {
  return {
    documents: createDocumentFacts(src.authorizer),
    training: createTrainingFacts(src.authorizer),
    risks: (identity) => src.risks.navFacts(identity, startOfUtcDay(new Date())),
    incidents: (identity) => src.incidents.navFacts(identity),
    audits: (identity) => src.audits.navFacts(identity, startOfUtcDay(new Date())),
    reviews: (identity) =>
      src.managementReviews.navFacts(identity, startOfUtcDay(new Date())),
    inventory: (identity) => src.inventory.navFacts(identity),
    async ofi(identity) {
      const s = await src.ofi.stats(identity);
      return {
        total: s.total,
        open: s.pending + s.inProgress,
        unowned: s.unowned ?? 0,
        stale: s.stale ?? 0,
      };
    },
    async tender(identity) {
      const s = await src.tender.overview(identity);
      return {
        open: s.open,
        dueSoon: s.dueSoon,
        dueNow: s.dueNow,
        questions: s.questions,
        ready: s.approved + s.accepted,
        awaitingSignoff: s.awaitingSignoff ?? 0,
      };
    },
    async suppliers(identity) {
      const t = (await src.suppliers.overview(identity)).totals;
      return {
        live: t.live,
        approved: t.approved,
        docsExpired: t.docsExpired,
        docsSoon: t.docsSoon,
        docsMissing: t.docsMissing,
        evaluationsOverdue: t.evaluationsOverdue,
      };
    },
    async compliance(identity) {
      const { standards, clauses } = await src.liveCompliance.health(identity);
      const distinct = (status: string) =>
        new Set(clauses.filter((c) => c.status === status).map((c) => c.clause)).size;
      return {
        standards: standards.map((s) => ({
          name: s.standard,
          sustained: s.sustained,
          total: s.total,
        })),
        lapsed: distinct("lapsed"),
        atRisk: distinct("risk"),
        inPlace: distinct("sus") + distinct("impl"),
      };
    },
    async tasks(identity) {
      const now = new Date();
      // Only mine: the default list also includes tasks the user created.
      const dueBy = async (dueBefore: Date, statusPreset: "complete" | "incomplete") =>
        (
          await src.tasks.list(identity, {
            page: 1,
            pageSize: 1,
            statusPreset,
            assigneeId: identity.subjectId,
            dueBefore,
          })
        ).total;
      const today = endOfUtcDay(now);
      const yesterday = endOfUtcDay(now, -1);
      const [dueThisWeek, dueNow, overdue, doneByToday, doneByYesterday] =
        await Promise.all([
          dueBy(endOfUtcDay(now, 6), "incomplete"),
          dueBy(today, "incomplete"),
          dueBy(yesterday, "incomplete"),
          dueBy(today, "complete"),
          dueBy(yesterday, "complete"),
        ]);
      const todayDone = Math.max(0, doneByToday - doneByYesterday);
      return {
        dueThisWeek,
        dueNow,
        overdue,
        todayDone,
        todayTotal: todayDone + Math.max(0, dueNow - overdue),
      };
    },
  };
}
