/**
 * The Compliance Passport's view of other modules: organisation details, the
 * Relyable rating, live compliance, completed audits and management reviews.
 * Read only, trusted (the passport service decides who sees what).
 */
import { getAuditModel } from "../../audits/repositories/audit.model";
import { getManagementReviewModel } from "../../management-reviews/repositories/management-review.model";
import { createOrganisationRepository } from "../../organisation/repositories/organisation.repository";
import { createRelyableSnapshotRepository } from "../../relyable/repositories/relyable-snapshot.repository";
import type { EntryEvent } from "../engine/passport";
import type { GrowthPassportPort } from "../services/engine-context";

export type PassportComplianceSource = {
  standardsSummary(organizationId: string): Promise<Array<{ standard: string; percentage: number }>>;
};

const iso = (d: unknown) => (d instanceof Date ? d.toISOString() : typeof d === "string" ? d : null);

/** compliance: resolved on each call, as live compliance is created after Growth. */
export function createGrowthPassportAdapter(opts: {
  compliance: () => PassportComplianceSource | null;
  onError?: (err: unknown, section: string) => void;
}): GrowthPassportPort {
  const safe = async <T>(section: string, run: () => Promise<T>, fallback: T): Promise<T> => {
    try {
      return await run();
    } catch (err) {
      opts.onError?.(err, section);
      return fallback;
    }
  };
  const snapshots = createRelyableSnapshotRepository();

  return {
    async org(organizationId) {
      const o = await createOrganisationRepository().findById(organizationId);
      return {
        name: o?.name?.trim() || "Organisation",
        companyNumber: o?.companyNumber?.trim() || null,
        sector: o?.industry?.trim() || null,
      };
    },

    rating: (organizationId) =>
      safe(
        "rating",
        async () => {
          const s = await snapshots.latest(organizationId);
          return s ? { value: s.score, band: s.band, label: s.bandName || null, tier: s.tier ?? null } : null;
        },
        null
      ),

    compliance: (organizationId) =>
      safe(
        "compliance",
        async () => {
          const src = opts.compliance();
          if (!src) return [];
          return (await src.standardsSummary(organizationId)).map((s) => ({ standard: s.standard, auditReady: s.percentage }));
        },
        []
      ),

    async events(organizationId, since) {
      const [audits, reviews, ratings] = await Promise.all([
        safe(
          "audits",
          () =>
            getAuditModel()
              .find(
                { organizationId, deletedAt: null, "completed.status": true, "completed.on": { $gte: since } },
                { _id: 1, type: 1, "completed.on": 1 }
              )
              .sort({ "completed.on": -1 })
              .limit(50)
              .lean(),
          []
        ),
        safe(
          "reviews",
          () =>
            getManagementReviewModel()
              .find({ organizationId, deletedAt: null, "completed.status": true, date: { $gte: since } }, { _id: 1, date: 1, completed: 1 })
              .sort({ date: -1 })
              .limit(20)
              .lean(),
          []
        ),
        safe("ratings", () => snapshots.listDaily(organizationId, since, new Date()), []),
      ]);

      const out: EntryEvent[] = [];
      for (const a of audits as Array<Record<string, unknown>>) {
        const at = iso((a.completed as { on?: Date } | undefined)?.on);
        if (!at) continue;
        const external = /external/i.test(String(a.type ?? ""));
        out.push({
          type: "auditCompleted",
          at,
          head: external ? "EXTERNAL AUDIT" : "INTERNAL AUDIT",
          title: "Completed",
          // Audit titles are internal; the stamp says only what kind of audit it was.
          note: null,
          sourceId: String(a._id),
        });
      }
      for (const r of reviews as Array<Record<string, unknown>>) {
        const at = iso((r.completed as { on?: Date } | undefined)?.on) ?? iso(r.date);
        if (!at) continue;
        out.push({ type: "reviewHeld", at, head: "MANAGEMENT REVIEW", title: "Held", note: null, sourceId: String(r._id) });
      }
      // A band move between consecutive daily ratings is an entry. Bands run A (best) to E.
      const days = [...ratings].sort((x, y) => String(x.computedAt).localeCompare(String(y.computedAt)));
      for (let i = 1; i < days.length; i++) {
        const from = days[i - 1]!.band;
        const to = days[i]!.band;
        if (from === to) continue;
        out.push({
          type: "ratingChanged",
          at: days[i]!.computedAt,
          head: to < from ? "RATING RAISED" : "RATING CHANGED",
          title: `${from} → ${to}`,
          note: `Relyable score ${days[i]!.score}`,
          sourceId: `rating:${days[i]!.computedAt.slice(0, 10)}`,
        });
      }
      return out;
    },
  };
}
