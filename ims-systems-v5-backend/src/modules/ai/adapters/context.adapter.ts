/**
 * Real AiContextPort — permission-scoped search + get-by-id for Alice chat.
 */

import type { Authorizer, SecurityIdentity } from "../../../security";
import { getActivityModel } from "../../activities/repositories/activity.model";
import { getAuditModel } from "../../audits/repositories/audit.model";
import { getControlStatusModel } from "../../compliance/repositories/control-status.model";
import { getDocumentTreeModel } from "../../document-management/repositories/document-tree.model";
import { listVisibleRepositoryIds } from "../../document-management";
import { getIncidentModel } from "../../incidents/repositories/incident.model";
import { getOfiModel } from "../../ofi/repositories/ofi.model";
import { getRiskModel } from "../../risks/repositories/risk.model";
import {
  resolveRegisterScope,
  withScope,
  type RegisterScopePort,
} from "../registers/scope";
import { getTaskModel } from "../../tasks/repositories/task.model";
import { resolveTaskAccess, withTaskVisibility } from "../../tasks/lib/visibility";
import type { GlobalSearchService } from "../../search/services/search.service";
import {
  auditCard,
  complianceControlCard,
  documentCard,
  incidentCard,
  ofiCard,
  riskCard,
  taskCard,
  toListCard,
  truncate,
} from "../lib/context-cards";
import {
  enrichAliceCard,
  enrichAliceCards,
  enrichAliceText,
} from "../lib/resolve-entity-labels";
import type { AiContextPort } from "../ports";
import type { AiContextCard } from "../types/chat";

async function canRead(
  authorizer: Authorizer,
  identity: SecurityIdentity,
  resourceType: string
): Promise<boolean> {
  try {
    return await authorizer.allow({
      identity,
      action: "read",
      resourceType,
      organizationId: identity.organizationId,
    });
  } catch {
    return false;
  }
}

function mapSearchItem(item: {
  type: string;
  id: string;
  title: string;
  subtitle: string | null;
  route: string;
}): AiContextCard {
  const moduleMap: Record<string, string> = {
    Risk: "risks",
    Incident: "incidents",
    Audit: "audits",
    Document: "documents",
    OFI: "ofi",
    Compliance: "compliance",
    Supplier: "suppliers",
    Customer: "customers",
    User: "users",
    Task: "tasks",
  };
  const module = moduleMap[item.type] ?? item.type.toLowerCase();
  return toListCard({
    module,
    id: item.id,
    reference: item.subtitle,
    title: item.title,
    status: null,
    summary: truncate(
      [item.subtitle, item.title].filter(Boolean).join(" — "),
      160
    ),
    href: item.route,
  });
}

export function createAiContextAdapter(deps: {
  authorizer: Authorizer;
  search: GlobalSearchService;
  /** Risk/incident list scope (functional units); dev stub = all units. */
  recordScope?: RegisterScopePort;
}): AiContextPort {
  const scopeFor = (identity: SecurityIdentity, organizationId: string) =>
    resolveRegisterScope(deps.recordScope, identity, organizationId);
  const adapter: AiContextPort = {
    async searchRecords(input) {
      const results = await deps.search.search(
        input.identity,
        input.query,
        input.limit ?? 6
      );
      return enrichAliceCards(
        input.organizationId,
        results.items.map(mapSearchItem)
      );
    },

    async getRecordCard(input) {
      const { organizationId, identity, module, id } = input;
      const resourceType =
        module === "documents"
          ? "document-management"
          : module === "ofi"
            ? "ofi"
            : module === "compliance"
              ? "compliance"
              : module;

      if (!(await canRead(deps.authorizer, identity, resourceType))) {
        return null;
      }

      if (module === "risks") {
        const doc = await getRiskModel()
          .findOne(withScope({ _id: id, organizationId, deletedAt: null }, await scopeFor(identity, organizationId)))
          .lean();
        return enrichAliceCard(
          organizationId,
          doc ? riskCard(doc as Record<string, unknown>) : null
        );
      }
      if (module === "incidents") {
        const doc = await getIncidentModel()
          .findOne(withScope({ _id: id, organizationId, deletedAt: null }, await scopeFor(identity, organizationId)))
          .lean();
        return enrichAliceCard(
          organizationId,
          doc ? incidentCard(doc as Record<string, unknown>) : null
        );
      }
      if (module === "audits") {
        const doc = await getAuditModel()
          .findOne(withScope({ _id: id, organizationId, deletedAt: null }, await scopeFor(identity, organizationId)))
          .lean();
        return enrichAliceCard(
          organizationId,
          doc ? auditCard(doc as Record<string, unknown>) : null
        );
      }
      if (module === "documents" || module === "documenttrees") {
        const doc = await getDocumentTreeModel()
          .findOne({
            _id: id,
            organizationId,
            deletedAt: null,
            type: "document",
            // Repository privacy: same rule as the repository list.
            repositoryId: {
              $in: await listVisibleRepositoryIds(
                organizationId,
                identity.subjectId
              ),
            },
          })
          .lean();
        if (!doc) return null;
        const card = documentCard(doc as Record<string, unknown>);
        // Lightweight "extraction": metadata only (binary OCR/text extract later).
        const data = (doc as { documentData?: Record<string, unknown> })
          .documentData;
        const fileName =
          (data?.storageInfo as { Name?: string } | undefined)?.Name ??
          String((doc as { name?: string }).name ?? "");
        card.summary = truncate(
          `${card.summary}\nFile: ${fileName}. Full-file text extraction is not enabled; use document metadata and linked compliance evidence.`
        );
        return enrichAliceCard(organizationId, card);
      }
      if (module === "ofi" || module === "cips") {
        const doc = await getOfiModel()
          .findOne(withScope({ _id: id, organizationId, deletedAt: null }, await scopeFor(identity, organizationId)))
          .lean();
        return enrichAliceCard(
          organizationId,
          doc ? ofiCard(doc as Record<string, unknown>) : null
        );
      }
      if (module === "compliance") {
        const doc = await getControlStatusModel()
          .findOne({ _id: id, organizationId })
          .lean();
        return enrichAliceCard(
          organizationId,
          doc ? complianceControlCard(doc as Record<string, unknown>) : null
        );
      }
      if (module === "tasks") {
        // The Tasks module's rule: manage sees every task, others their own.
        const access = await resolveTaskAccess(deps.authorizer, identity);
        if (!access.read) return null;
        const doc = await getTaskModel()
          .findOne(withTaskVisibility({ _id: id, organizationId, deletedAt: null }, access))
          .lean();
        return enrichAliceCard(
          organizationId,
          doc ? taskCard(doc as Record<string, unknown>) : null
        );
      }
      return null;
    },

    async listOpenByModule(input) {
      const { organizationId, identity, module } = input;
      const limit = Math.min(25, Math.max(1, input.limit ?? 6));
      const filters = input.filters ?? {};
      const resourceType =
        module === "documents"
          ? "document-management"
          : module === "ofi"
            ? "ofi"
            : module === "compliance"
              ? "compliance"
              : module;
      if (!(await canRead(deps.authorizer, identity, resourceType))) {
        return [];
      }

      const asList = async (cards: AiContextCard[]) =>
        enrichAliceCards(organizationId, cards.map(toListCard));

      if (module === "tasks") {
        const filter: Record<string, unknown> = {
          organizationId,
          deletedAt: null,
        };
        if (filters.openOnly !== false) {
          filter.status = { $ne: "Complete" };
        }
        if (filters.priorityHigh || filters.priority === "High") {
          filter.priority = "High";
        } else if (filters.priority === "Medium" || filters.priority === "Low") {
          filter.priority = filters.priority;
        }
        if (filters.overdue) {
          filter.dueDate = { $lt: new Date() };
          filter.status = { $ne: "Complete" };
        }
        if (
          typeof filters.updatedSinceDays === "number" &&
          filters.updatedSinceDays > 0
        ) {
          const since = new Date();
          since.setUTCDate(since.getUTCDate() - filters.updatedSinceDays);
          filter.updatedAt = { $gte: since };
        }
        if (filters.assigneeIds && filters.assigneeIds.length > 0) {
          filter["assignees.userId"] = { $in: filters.assigneeIds };
        }
        if (filters.businessUnitIds && filters.businessUnitIds.length > 0) {
          filter.businessUnitId = { $in: filters.businessUnitIds };
        }
        const access = await resolveTaskAccess(deps.authorizer, identity);
        const docs = await getTaskModel()
          .find(withTaskVisibility(filter, access))
          .sort({ priority: 1, dueDate: 1, updatedAt: -1 })
          .limit(limit)
          .lean();
        // Priority enum sorts alphabetically (High before Low before Medium) —
        // re-rank High first for prompt quality.
        const ranked = [...docs].sort((a, b) => {
          const rank = (p: unknown) =>
            p === "High" ? 0 : p === "Medium" ? 1 : 2;
          const pr =
            rank((a as { priority?: string }).priority) -
            rank((b as { priority?: string }).priority);
          if (pr !== 0) return pr;
          const da = (a as { dueDate?: Date }).dueDate
            ? new Date(String((a as { dueDate?: Date }).dueDate)).getTime()
            : Number.POSITIVE_INFINITY;
          const db = (b as { dueDate?: Date }).dueDate
            ? new Date(String((b as { dueDate?: Date }).dueDate)).getTime()
            : Number.POSITIVE_INFINITY;
          return da - db;
        });
        return await asList(ranked.map((d) => taskCard(d as Record<string, unknown>)));
      }

      if (module === "risks") {
        const filter: Record<string, unknown> = {
          organizationId,
          deletedAt: null,
        };
        const riskStatus = filters.riskStatus?.trim();
        const includeClosed = filters.includeClosed === true;
        if (riskStatus === "Escalated") {
          Object.assign(filter, {
            "mitigated.status": { $ne: true },
            "accepted.status": { $ne: true },
            "escalated.status": true,
          });
        } else if (riskStatus === "Accepted") {
          Object.assign(filter, {
            "mitigated.status": { $ne: true },
            "accepted.status": true,
          });
        } else if (riskStatus === "Mitigated") {
          Object.assign(filter, { "mitigated.status": true });
        } else if (riskStatus === "Open") {
          Object.assign(filter, {
            "mitigated.status": { $ne: true },
            "accepted.status": { $ne: true },
            "escalated.status": { $ne: true },
          });
        } else if (!includeClosed && filters.openOnly !== false) {
          // Default open-ish: not mitigated
          Object.assign(filter, {
            "mitigated.status": { $ne: true },
          });
        }
        if (
          typeof filters.updatedSinceDays === "number" &&
          filters.updatedSinceDays > 0
        ) {
          const since = new Date();
          since.setUTCDate(since.getUTCDate() - filters.updatedSinceDays);
          filter.updatedAt = { $gte: since };
        }
        if (filters.involvedPersonIds && filters.involvedPersonIds.length > 0) {
          filter.$or = [
            { raisedBy: { $in: filters.involvedPersonIds } },
            { ownerId: { $in: filters.involvedPersonIds } },
          ];
        } else {
          if (filters.raisedByIds && filters.raisedByIds.length > 0) {
            filter.raisedBy = { $in: filters.raisedByIds };
          }
          if (filters.ownerIds && filters.ownerIds.length > 0) {
            filter.ownerId = { $in: filters.ownerIds };
          }
        }
        if (filters.businessUnitIds && filters.businessUnitIds.length > 0) {
          filter.businessUnitId = { $in: filters.businessUnitIds };
        }
        const sortDir = filters.sortDir === "asc" ? 1 : -1;
        const sortBy = filters.sortBy ?? "updatedAt";
        let docs: Record<string, unknown>[];
        if (sortBy === "score") {
          const raw = await getRiskModel()
            .find(withScope(filter, await scopeFor(identity, organizationId)))
            .limit(200)
            .lean();
          docs = [...raw]
            .map((d) => d as Record<string, unknown>)
            .sort((a, b) => {
              const scoreOf = (row: Record<string, unknown>) => {
                const cur = row.currentScore as
                  | { likelihood?: number; consequence?: number }
                  | undefined;
                return (
                  Number(cur?.likelihood ?? 0) * Number(cur?.consequence ?? 0)
                );
              };
              return sortDir === 1
                ? scoreOf(a) - scoreOf(b)
                : scoreOf(b) - scoreOf(a);
            })
            .slice(0, limit);
        } else {
          const sortField = sortBy === "raisedOn" ? "raisedOn" : "updatedAt";
          docs = (await getRiskModel()
            .find(withScope(filter, await scopeFor(identity, organizationId)))
            .sort({ [sortField]: sortDir })
            .limit(limit)
            .lean()) as Record<string, unknown>[];
        }
        return await asList(docs.map((d) => riskCard(d)));
      }
      if (module === "incidents") {
        // Incidents have no status field: open = not resolved.
        const incidentFilter: Record<string, unknown> = {
          organizationId,
          deletedAt: null,
          "resolved.status": { $ne: true },
        };
        if (filters.priorityHigh) {
          incidentFilter.priority = { $in: ["P1", "Critical", "High"] };
        }
        if (filters.ownerIds && filters.ownerIds.length > 0) {
          incidentFilter.ownerId = { $in: filters.ownerIds };
        }
        if (filters.businessUnitIds && filters.businessUnitIds.length > 0) {
          incidentFilter.businessUnitId = { $in: filters.businessUnitIds };
        }
        const docs = await getIncidentModel()
          .find(withScope(incidentFilter, await scopeFor(identity, organizationId)))
          .sort({ updatedAt: -1 })
          .limit(limit)
          .lean();
        return await asList(
          docs.map((d) => incidentCard(d as Record<string, unknown>))
        );
      }
      if (module === "audits") {
        // Audits have no status field: open = not completed.
        const docs = await getAuditModel()
          .find(
            withScope(
              { organizationId, deletedAt: null, "completed.status": { $ne: true } },
              await scopeFor(identity, organizationId)
            )
          )
          .sort({ startDate: 1, updatedAt: -1 })
          .limit(limit)
          .lean();
        return await asList(docs.map((d) => auditCard(d as Record<string, unknown>)));
      }
      if (module === "ofi" || module === "cips") {
        const ofiFilter: Record<string, unknown> = {
          organizationId,
          deletedAt: null,
          // OFIs have no status field: open = not implemented.
          "implemented.status": { $ne: "Implemented" },
        };
        if (filters.ownerIds && filters.ownerIds.length > 0) {
          ofiFilter.ownerId = { $in: filters.ownerIds };
        }
        if (filters.businessUnitIds && filters.businessUnitIds.length > 0) {
          ofiFilter.businessUnitId = { $in: filters.businessUnitIds };
        }
        const docs = await getOfiModel()
          .find(withScope(ofiFilter, await scopeFor(identity, organizationId)))
          .sort({ updatedAt: -1 })
          .limit(limit)
          .lean();
        return await asList(docs.map((d) => ofiCard(d as Record<string, unknown>)));
      }
      if (module === "documents") {
        const docs = await getDocumentTreeModel()
          .find({
            organizationId,
            deletedAt: null,
            type: "document",
            status: "Published",
            repositoryId: {
              $in: await listVisibleRepositoryIds(
                organizationId,
                identity.subjectId
              ),
            },
          })
          .sort({ updatedAt: -1 })
          .limit(limit)
          .lean();
        return await asList(
          docs.map((d) => documentCard(d as Record<string, unknown>))
        );
      }
      if (module === "compliance") {
        const filter: Record<string, unknown> = {
          organizationId,
          isLocked: false,
        };
        if (filters.selectedOnly !== false) {
          filter.selected = "Selected";
        }
        if (filters.notImplementedOnly !== false) {
          filter.state = { $ne: "Implemented" };
        }
        const docs = await getControlStatusModel()
          .find(filter)
          .sort({ compliancePercentage: 1, updatedAt: -1 })
          .limit(limit)
          .lean();
        return await asList(
          docs.map((d) =>
            complianceControlCard(d as Record<string, unknown>)
          )
        );
      }
      return [];
    },

    async analyticsRisks(input) {
      if (!(await canRead(deps.authorizer, input.identity, "risks"))) {
        return {
          cards: [],
          meta: { status: "forbidden", module: "risks" },
        };
      }
      const filter: Record<string, unknown> = {
        organizationId: input.organizationId,
        deletedAt: null,
      };
      if (!input.includeClosed) {
        filter["mitigated.status"] = { $ne: true };
      }
      const limit = Math.min(25, Math.max(1, input.limit ?? 3));
      const Model = getRiskModel();
      const riskScope = await scopeFor(input.identity, input.organizationId);

      if (input.metric === "counts_by_status") {
        const all = await Model.find(
          withScope({ organizationId: input.organizationId, deletedAt: null }, riskScope)
        )
          .select({
            mitigated: 1,
            accepted: 1,
            escalated: 1,
          })
          .lean();
        const counts = {
          total: all.length,
          open: 0,
          escalated: 0,
          accepted: 0,
          mitigated: 0,
        };
        for (const row of all) {
          const r = row as {
            mitigated?: { status?: boolean };
            accepted?: { status?: boolean };
            escalated?: { status?: boolean };
          };
          if (r.mitigated?.status) counts.mitigated += 1;
          else if (r.accepted?.status) counts.accepted += 1;
          else if (r.escalated?.status) counts.escalated += 1;
          else counts.open += 1;
        }
        return {
          cards: [],
          meta: { status: "ok", metric: input.metric, counts },
        };
      }

      let sort: Record<string, 1 | -1> = { raisedOn: 1 };
      if (input.metric === "newest_raised") sort = { raisedOn: -1 };
      if (input.metric === "highest_score") {
        const raw = await Model.find(withScope(filter, riskScope)).limit(200).lean();
        const ranked = [...raw]
          .map((d) => d as Record<string, unknown>)
          .sort((a, b) => {
            const scoreOf = (row: Record<string, unknown>) => {
              const cur = row.currentScore as
                | { likelihood?: number; consequence?: number }
                | undefined;
              return (
                Number(cur?.likelihood ?? 0) * Number(cur?.consequence ?? 0)
              );
            };
            return scoreOf(b) - scoreOf(a);
          })
          .slice(0, limit);
        return {
          cards: await enrichAliceCards(
            input.organizationId,
            ranked.map((d) => toListCard(riskCard(d)))
          ),
          meta: {
            status: "ok",
            metric: input.metric,
            count: ranked.length,
          },
        };
      }

      const docs = await Model.find(withScope(filter, riskScope)).sort(sort).limit(limit).lean();
      return {
        cards: await enrichAliceCards(
          input.organizationId,
          docs.map((d) => toListCard(riskCard(d as Record<string, unknown>)))
        ),
        meta: {
          status: "ok",
          metric: input.metric,
          count: docs.length,
          includeClosed: Boolean(input.includeClosed),
        },
      };
    },

    async analyticsCompliance(input) {
      if (!(await canRead(deps.authorizer, input.identity, "compliance"))) {
        return {
          cards: [],
          meta: { status: "forbidden", module: "compliance" },
        };
      }
      const limit = Math.min(25, Math.max(1, input.limit ?? 8));
      const orgId = input.organizationId;
      const gaps = await getControlStatusModel()
        .find({
          organizationId: orgId,
          selected: "Selected",
          isLocked: false,
          state: { $ne: "Implemented" },
        })
        .sort({ compliancePercentage: 1, updatedAt: -1 })
        .limit(limit)
        .lean();
      const selectedTotal = await getControlStatusModel().countDocuments({
        organizationId: orgId,
        selected: "Selected",
        isLocked: false,
      });
      const implemented = await getControlStatusModel().countDocuments({
        organizationId: orgId,
        selected: "Selected",
        isLocked: false,
        state: "Implemented",
      });
      const cards = await enrichAliceCards(
        orgId,
        gaps.map((d) =>
          toListCard(complianceControlCard(d as Record<string, unknown>))
        )
      );
      return {
        cards,
        meta: {
          status: "ok",
          focus: input.focus,
          selectedTotal,
          implemented,
          notImplemented: Math.max(0, selectedTotal - implemented),
          gapCount: gaps.length,
        },
      };
    },

    async analyticsOrgHealth(input) {
      const limit = Math.min(8, Math.max(1, input.limit ?? 5));
      const cards: AiContextCard[] = [];
      const sections: Record<string, number> = {};

      const healthScope = await scopeFor(input.identity, input.organizationId);
      if (await canRead(deps.authorizer, input.identity, "risks")) {
        const risks = await getRiskModel()
          .find(
            withScope(
              {
                organizationId: input.organizationId,
                deletedAt: null,
                "mitigated.status": { $ne: true },
                "escalated.status": true,
              },
              healthScope
            )
          )
          .sort({ updatedAt: -1 })
          .limit(limit)
          .lean();
        sections.escalatedRisks = risks.length;
        cards.push(
          ...risks.map((d) =>
            toListCard(riskCard(d as Record<string, unknown>))
          )
        );
      }
      const taskAccess = await resolveTaskAccess(deps.authorizer, input.identity);
      if (taskAccess.read) {
        const tasks = await getTaskModel()
          .find(
            withTaskVisibility(
              {
                organizationId: input.organizationId,
                deletedAt: null,
                status: { $ne: "Complete" },
                dueDate: { $lt: new Date() },
              },
              taskAccess
            )
          )
          .sort({ dueDate: 1 })
          .limit(limit)
          .lean();
        sections.overdueTasks = tasks.length;
        cards.push(
          ...tasks.map((d) =>
            toListCard(taskCard(d as Record<string, unknown>))
          )
        );
      }
      if (await canRead(deps.authorizer, input.identity, "incidents")) {
        const incidentFilter: Record<string, unknown> = {
          organizationId: input.organizationId,
          deletedAt: null,
          "resolved.status": { $ne: true },
          priority: { $in: ["P1", "Critical", "High"] },
        };
        const incidents = await getIncidentModel()
          .find(withScope(incidentFilter, healthScope))
          .sort({ updatedAt: -1 })
          .limit(limit)
          .lean();
        sections.openHighIncidents = incidents.length;
        cards.push(
          ...incidents.map((d) =>
            toListCard(incidentCard(d as Record<string, unknown>))
          )
        );
      }
      if (await canRead(deps.authorizer, input.identity, "compliance")) {
        const gaps = await getControlStatusModel()
          .find({
            organizationId: input.organizationId,
            selected: "Selected",
            state: { $ne: "Implemented" },
            isLocked: false,
          })
          .sort({ compliancePercentage: 1 })
          .limit(limit)
          .lean();
        sections.complianceGaps = gaps.length;
        cards.push(
          ...gaps.map((d) =>
            toListCard(complianceControlCard(d as Record<string, unknown>))
          )
        );
      }

      return {
        cards: await enrichAliceCards(
          input.organizationId,
          cards.slice(0, limit * 4)
        ),
        meta: {
          status: "ok",
          sections,
          message:
            "Attention areas: escalated risks, overdue tasks, high-priority open incidents, non-implemented selected controls.",
        },
      };
    },

    async getActivitiesSummary(input) {
      // Activity text belongs to its record: read it only when the record is
      // readable by this user (permission + unit scope).
      const card = await adapter.getRecordCard({
        organizationId: input.organizationId,
        identity: input.identity,
        module: input.module,
        id: input.id,
      }).catch(() => null);
      if (!card) return [];
      const moduleType =
        input.module === "documents"
          ? "documenttrees"
          : input.module === "ofi"
            ? "cips"
            : input.module === "compliance"
              ? "controlstatuses"
              : input.module === "tasks"
                ? "tasks"
                : input.module;
      const docs = await getActivityModel()
        .find({
          organizationId: input.organizationId,
          moduleType: moduleType as
            | "risks"
            | "incidents"
            | "audits"
            | "tasks"
            | "documenttrees"
            | "cips"
            | "controlstatuses",
          moduleId: input.id,
        })
        .sort({ createdAt: -1 })
        .limit(input.limit ?? 5)
        .lean()
        .catch(() => []);
      const lines = docs.map((row) =>
        truncate(String((row as { value?: string }).value ?? ""), 160)
      );
      return Promise.all(
        lines.map((line) => enrichAliceText(input.organizationId, line))
      );
    },

    async searchDocuments(input) {
      if (
        !(await canRead(
          deps.authorizer,
          input.identity,
          "document-management"
        ))
      ) {
        return [];
      }
      const q = input.query.trim();
      if (q.length < 2) return [];
      const limit = Math.min(10, Math.max(1, input.limit ?? 6));
      const pattern = {
        $regex: q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
        $options: "i",
      };
      const docs = await getDocumentTreeModel()
        .find({
          organizationId: input.organizationId,
          deletedAt: null,
          type: "document",
          // Current versions only; privacy as in the repository list.
          status: "Published",
          repositoryId: {
            $in: await listVisibleRepositoryIds(
              input.organizationId,
              input.identity.subjectId
            ),
          },
          $or: [
            { name: pattern },
            { reference: pattern },
            { "documentData.purpose": pattern },
          ],
        })
        .sort({ updatedAt: -1 })
        .limit(limit)
        .lean()
        .catch(() => []);
      return enrichAliceCards(
        input.organizationId,
        docs.map((d) =>
          toListCard(documentCard(d as Record<string, unknown>))
        )
      );
    },
  };
  return adapter;
}
