/**
 * Live calendar projection (L28, release 4 Dec 2026: the calendar showed one
 * audit and one task). Stored calendar events exist only for records a module
 * synced since the calendar shipped; migrated and older records never were.
 *
 * Instead of a backfill, every list for a date range also reads the dated
 * records straight from the modules: audits, task due dates, risk reviews,
 * management reviews, supplier evaluations, training sessions and expiries,
 * inventory checks and document reviews. A stored event for the same record
 * wins (it may carry a time). Read-only: projected items open their record.
 *
 * Dec 2026 follow-up: most migrated records carry only event dates (risk and
 * incident raised/resolved, audit completed, OFI raised/implemented, training
 * completed) rather than a future due date, so the calendar still looked
 * empty. Those milestones are projected too. A record's primary item uses the
 * key `<ref>:<id>` (deduped against a stored event); milestones use their own
 * key so they still show next to a stored event for the same record.
 *
 * Same precedent as live-compliance/adapters/collectors.ts: read sibling
 * models directly, because this is an aggregation surface.
 */
import { getAuditModel } from "../../audits/repositories/audit.model";
import { getDocumentTreeModel } from "../../document-management/repositories/document-tree.model";
import { getIncidentModel } from "../../incidents/repositories/incident.model";
import {
  createInventorySnapshotCollector,
  createTrainingSnapshotCollector,
} from "../../live-compliance/adapters/collectors";
import { getManagementReviewModel } from "../../management-reviews/repositories/management-review.model";
import { getOfiModel } from "../../ofi/repositories/ofi.model";
import { getRiskModel } from "../../risks/repositories/risk.model";
import { nextEvalDate } from "../../supplier/lib/asl-rules";
import { createAslSettingsRepository } from "../../supplier/repositories/asl-settings.repository";
import { createAslSupplierRepository } from "../../supplier/repositories/asl-supplier.repository";
import { getTaskModel } from "../../tasks/repositories/task.model";
import { getTrainingCompetencyModel } from "../../training/repositories/training-competency.model";
import { getTrainingPersonModel } from "../../training/repositories/training-person.model";
import { getTrainingRecordModel } from "../../training/repositories/training-record.model";
import { getTrainingSessionModel } from "../../training/repositories/training-session.model";
import type { CalendarListScope, CalendarProjectionPort } from "../ports";
import type { CalendarEvent, CalendarEventColor, CalendarEventReference } from "../types";

/** Larger ranges are not projected (the page asks for a month or a week). */
export const MAX_PROJECTION_DAYS = 120;


type Item = {
  key: string;
  ref: CalendarEventReference;
  recordId: string;
  title: string;
  description?: string;
  day: Date;
  color: CalendarEventColor;
  href: string;
  businessUnitId?: string | null;
};

const isoDay = (d: Date) => d.toISOString().slice(0, 10);
/** YYYY-MM-DD string → midnight UTC. */
const dayDate = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00.000Z`);

function toEvent(organizationId: string, item: Item): CalendarEvent {
  const start = new Date(item.day);
  const end = new Date(start.getTime() + 60 * 60_000);
  return {
    id: `live:${item.key}`,
    organizationId,
    reference: "",
    title: item.title,
    description: item.description ?? "",
    start,
    end,
    color: item.color,
    systemEventId: item.recordId,
    eventReference: item.ref,
    attendeeIds: [],
    groupIds: item.businessUnitId ? [item.businessUnitId] : [],
    createdBy: "system",
    createdOn: start,
    updatedBy: null,
    updatedOn: null,
    deletedAt: null,
    createdAt: start,
    updatedAt: start,
    projected: true,
    href: item.href,
  };
}

function inScope(scope: CalendarListScope, businessUnitId?: string | null): boolean {
  if (scope.mode === "all" || !businessUnitId) return true;
  return scope.businessUnitIds.includes(businessUnitId);
}

export function createCalendarLiveProjection(): CalendarProjectionPort {
  return {
    async project({ organizationId, subjectId, from, to, scope }) {
      if (to.getTime() - from.getTime() > MAX_PROJECTION_DAYS * 86_400_000) return [];
      const range = { $gte: from, $lte: to };
      const fromDay = isoDay(from);
      const toDay = isoDay(to);
      const today = isoDay(new Date());
      const items: Item[] = [];
      const live = { organizationId, deletedAt: null };

      const [audits, tasks, risks, reviews, aslSuppliers, sessions, documents, incidents, ofis, records] = await Promise.all([
        // Most migrated audits have no schedule date, only a completion date.
        getAuditModel()
          .find(
            { ...live, $or: [{ startDate: range }, { "completed.on": range }] },
            { reference: 1, title: 1, type: 1, startDate: 1, completed: 1, businessUnitId: 1 }
          )
          .lean()
          .exec(),
        // Tasks are private to their creator and assignees (as in the task list).
        getTaskModel()
          .find(
            {
              ...live,
              dueDate: range,
              status: { $ne: "Complete" },
              $or: [{ createdBy: subjectId }, { "assignees.userId": subjectId }],
            },
            { reference: 1, name: 1, dueDate: 1, businessUnitId: 1 }
          )
          .lean()
          .exec(),
        // Review due (open risks) plus raised / escalated / mitigated / accepted.
        getRiskModel()
          .find(
            {
              ...live,
              $or: [
                { nextReviewDate: range, "mitigated.status": { $ne: true } },
                { raisedOn: range },
                { "escalated.on": range },
                { "mitigated.on": range },
                { "accepted.on": range },
              ],
            },
            {
              reference: 1,
              title: 1,
              nextReviewDate: 1,
              raisedOn: 1,
              escalated: 1,
              mitigated: 1,
              accepted: 1,
              businessUnitId: 1,
            }
          )
          .lean()
          .exec(),
        getManagementReviewModel()
          .find({ ...live, date: range }, { reference: 1, title: 1, date: 1, completed: 1, businessUnitId: 1 })
          .lean()
          .exec(),
        // ASL: the evaluation due date is usually computed (last evaluation +
        // interval), so it cannot be range-queried; filtered below.
        createAslSupplierRepository().listAllLive(organizationId),
        getTrainingSessionModel()
          .find({ organizationId, date: { $gte: fromDay, $lte: toDay }, status: "Planned" }, { cid: 1, date: 1, attendees: 1 })
          .lean()
          .exec(),
        getDocumentTreeModel()
          .find(
            { ...live, type: "document", status: "Published", "documentData.reviewDate": range },
            { name: 1, "documentData.reviewDate": 1 }
          )
          .lean()
          .exec(),
        getIncidentModel()
          .find(
            {
              ...live,
              $or: [{ occurredOn: range }, { raisedOn: range }, { "resolved.on": range }],
            },
            { reference: 1, title: 1, occurredOn: 1, raisedOn: 1, resolved: 1, businessUnitId: 1 }
          )
          .lean()
          .exec(),
        getOfiModel()
          .find(
            { ...live, $or: [{ createdOn: range }, { "implemented.on": range }] },
            { reference: 1, title: 1, createdOn: 1, implemented: 1, businessUnitId: 1 }
          )
          .lean()
          .exec(),
        getTrainingRecordModel()
          .find(
            { organizationId, date: { $gte: fromDay, $lte: toDay } },
            { personId: 1, cid: 1, date: 1, result: 1 }
          )
          .lean()
          .exec(),
      ]);

      /** Calendar day of a value; null when missing or outside the range. */
      const dayIn = (value: unknown): Date | null => {
        if (value == null || value === "") return null;
        const d = value instanceof Date ? value : typeof value === "string" ? new Date(value) : null;
        if (!d || Number.isNaN(d.getTime())) return null;
        return d.getTime() >= from.getTime() && d.getTime() <= to.getTime() ? d : null;
      };
      const flagOn = (flag: unknown): unknown => (flag as { on?: unknown } | null | undefined)?.on;

      for (const a of audits) {
        const id = String(a._id);
        const done = Boolean((a.completed as { status?: boolean } | undefined)?.status);
        const href = `/audits/${a.type === "External" ? "external" : "internal"}?audit=${id}`;
        const businessUnitId = a.businessUnitId as string | undefined;
        const scheduled = dayIn(a.startDate);
        if (scheduled) {
          items.push({
            key: `audit:${id}`,
            ref: "audit",
            recordId: id,
            title: `${a.reference} ${a.title}${done ? " (completed)" : ""}`,
            day: scheduled,
            color: done ? "green" : "azure",
            href,
            businessUnitId,
          });
        }
        const completedOn = done ? dayIn(flagOn(a.completed)) : null;
        if (completedOn && (!scheduled || isoDay(scheduled) !== isoDay(completedOn))) {
          items.push({
            // Primary key when there is no schedule date (stored event wins).
            key: scheduled ? `audit-completed:${id}` : `audit:${id}`,
            ref: "audit",
            recordId: id,
            title: `Audit completed: ${a.reference} ${a.title}`,
            day: completedOn,
            color: "green",
            href,
            businessUnitId,
          });
        }
      }
      for (const t of tasks) {
        const id = String(t._id);
        items.push({
          key: `task:${id}`,
          ref: "task",
          recordId: id,
          title: `Task due: ${t.name}`,
          day: t.dueDate as Date,
          color: isoDay(t.dueDate as Date) < today ? "red" : "default",
          href: `/tasks?task=${id}`,
        });
      }
      for (const r of risks) {
        const id = String(r._id);
        const label = `${r.reference} ${r.title}`;
        const base = {
          ref: "risk" as const,
          recordId: id,
          href: `/risks?risk=${id}`,
          businessUnitId: r.businessUnitId as string | undefined,
        };
        const mitigated = Boolean((r.mitigated as { status?: boolean } | undefined)?.status);
        const review = mitigated ? null : dayIn(r.nextReviewDate);
        if (review) {
          items.push({ ...base, key: `risk:${id}`, title: `Risk review: ${label}`, day: review, color: "orange" });
        }
        const milestones: Array<[string, string, unknown, CalendarEventColor]> = [
          ["raised", "Risk raised", r.raisedOn, "red"],
          ["escalated", "Risk escalated", flagOn(r.escalated), "red"],
          ["mitigated", "Risk mitigated", flagOn(r.mitigated), "green"],
          ["accepted", "Risk accepted", flagOn(r.accepted), "azure"],
        ];
        for (const [kind, prefix, value, color] of milestones) {
          const day = dayIn(value);
          if (day) items.push({ ...base, key: `risk-${kind}:${id}`, title: `${prefix}: ${label}`, day, color });
        }
      }
      for (const i of incidents) {
        const id = String(i._id);
        const label = `${i.reference} ${i.title}`;
        const base = {
          ref: "incident" as const,
          recordId: id,
          href: `/incidents?incident=${id}`,
          businessUnitId: i.businessUnitId as string | undefined,
        };
        // When it happened if recorded, otherwise when it was reported.
        const happened = dayIn(i.occurredOn ?? i.raisedOn);
        if (happened) {
          items.push({ ...base, key: `incident:${id}`, title: `Incident: ${label}`, day: happened, color: "red" });
        }
        const resolvedOn = dayIn(flagOn(i.resolved));
        if (resolvedOn) {
          items.push({
            ...base,
            key: `incident-resolved:${id}`,
            title: `Incident resolved: ${label}`,
            day: resolvedOn,
            color: "green",
          });
        }
      }
      for (const o of ofis) {
        const id = String(o._id);
        const label = `${o.reference} ${o.title}`;
        const base = {
          ref: "ofi" as const,
          recordId: id,
          href: `/ofi?ofi=${id}`,
          businessUnitId: o.businessUnitId as string | undefined,
        };
        const raised = dayIn(o.createdOn);
        if (raised) items.push({ ...base, key: `ofi:${id}`, title: `OFI raised: ${label}`, day: raised, color: "azure" });
        const implemented = dayIn(flagOn(o.implemented));
        if (implemented) {
          items.push({ ...base, key: `ofi-implemented:${id}`, title: `OFI implemented: ${label}`, day: implemented, color: "green" });
        }
      }
      for (const m of reviews) {
        const id = String(m._id);
        const done = Boolean((m.completed as { status?: boolean } | undefined)?.status);
        items.push({
          key: `managementreview:${id}`,
          ref: "managementreview",
          recordId: id,
          title: `Management review: ${m.title}${done ? " (held)" : ""}`,
          day: m.date as Date,
          color: done ? "green" : "purple",
          href: `/management-reviews?review=${id}`,
          businessUnitId: m.businessUnitId as string | undefined,
        });
      }
      const activeSuppliers = aslSuppliers.filter((s) => s.status !== "Suspended" && s.status !== "Removed");
      if (activeSuppliers.length) {
        const settings = await createAslSettingsRepository("").getOrCreate(organizationId);
        const inDays = (iso: string | null | undefined) => {
          const day = iso?.slice(0, 10);
          return Boolean(day) && day! >= fromDay && day! <= toDay;
        };
        for (const s of activeSuppliers) {
          const evalDue = nextEvalDate(s, settings.interval);
          if (evalDue && inDays(evalDue)) {
            items.push({
              key: `supplier:${s.id}`,
              ref: "supplier",
              recordId: s.id,
              title: `Supplier evaluation due: ${s.name}`,
              day: dayDate(evalDue),
              color: evalDue < today ? "red" : "orange",
              href: `/suppliers?supplier=${s.id}&tab=evaluations`,
            });
          }
          for (const d of s.docs ?? []) {
            if (!d.exp || !inDays(d.exp)) continue;
            items.push({
              key: `supplier-doc:${s.id}:${d.id}`,
              ref: "supplier",
              recordId: s.id,
              title: `${d.type} expires: ${s.name}`,
              day: dayDate(d.exp),
              color: d.exp < today ? "red" : "orange",
              href: `/suppliers?supplier=${s.id}`,
            });
          }
        }
      }
      if (sessions.length || records.length) {
        const cids = [...new Set([...sessions.map((s) => s.cid), ...records.map((r) => r.cid)])];
        const personIds = [...new Set(records.map((r) => r.personId))];
        const [comps, people] = await Promise.all([
          getTrainingCompetencyModel().find({ organizationId, _id: { $in: cids } }, { name: 1 }).lean().exec(),
          personIds.length
            ? getTrainingPersonModel().find({ organizationId, _id: { $in: personIds } }, { name: 1 }).lean().exec()
            : Promise.resolve([]),
        ]);
        const names = new Map(comps.map((c) => [String(c._id), c.name as string]));
        const personNames = new Map(people.map((p) => [String(p._id), p.name as string]));
        // Completed training (a record is dated the day it was achieved).
        for (const r of records) {
          const id = String(r._id);
          items.push({
            key: `training-record:${id}`,
            ref: "training",
            recordId: String(r.personId),
            title: `Training completed: ${names.get(String(r.cid)) ?? "training"} (${personNames.get(String(r.personId)) ?? "person"})`,
            description: r.result ? `Result: ${r.result}` : "",
            day: dayDate(String(r.date)),
            color: "green",
            href: `/training?person=${r.personId}&record=${r.cid}`,
          });
        }
        for (const s of sessions) {
          const id = String(s._id);
          const count = (s.attendees as string[] | undefined)?.length ?? 0;
          items.push({
            key: `training-session:${id}`,
            ref: "training",
            recordId: id,
            title: `Training: ${names.get(String(s.cid)) ?? "session"}`,
            description: `${count} attendee${count === 1 ? "" : "s"}`,
            day: dayDate(String(s.date)),
            color: "green",
            href: `/training?view=sessions&session=${id}`,
          });
        }
      }
      for (const d of documents) {
        const id = String(d._id);
        const reviewDate = (d.documentData as { reviewDate?: Date } | undefined)?.reviewDate;
        if (!reviewDate) continue;
        items.push({
          key: `document:${id}`,
          ref: "document",
          recordId: id,
          title: `Document review: ${d.name}`,
          day: reviewDate,
          color: "default",
          href: `/documents?node=${id}`,
        });
      }

      // Computed dates: inventory checks and training expiries (same rules
      // as live compliance and the module pages).
      const [inventory, training] = await Promise.all([
        createInventorySnapshotCollector().collect(organizationId, today),
        createTrainingSnapshotCollector().collect(organizationId, today),
      ]);
      for (const c of inventory.inventory?.checks ?? []) {
        if (!c.nextDue || c.nextDue < fromDay || c.nextDue > toDay) continue;
        items.push({
          key: `asset:${c.assetId}:${c.checkName}`,
          ref: "asset",
          recordId: c.assetId,
          title: `${c.checkName} due: ${c.tag} ${c.name}`.trim(),
          day: dayDate(c.nextDue),
          color: c.nextDue < today ? "red" : "orange",
          href: `/inventory?asset=${c.assetId}&tab=checks&check=${encodeURIComponent(c.checkName)}`,
        });
      }
      for (const g of training.training?.gaps ?? []) {
        if (!g.next || g.next < fromDay || g.next > toDay) continue;
        items.push({
          key: `training-expiry:${g.personId}:${g.competencyId}`,
          ref: "training",
          recordId: g.personId,
          title: `${g.competencyName} expires: ${g.personName}`,
          day: dayDate(g.next),
          color: "red",
          href: `/training?person=${g.personId}&record=${g.competencyId}`,
        });
      }

      return items
        .filter((item) => inScope(scope, item.businessUnitId))
        .map((item) => toEvent(organizationId, item));
    },
  };
}
