/**
 * Deterministic document facts for ALICE tools: one document's full
 * record, filtered lists, analytics and clause gaps. Code computes;
 * ALICE explains. Every read applies module permission + repository
 * privacy, exactly like retrieval.
 */

import type { Model } from "mongoose";
import type { Authorizer, SecurityIdentity } from "../../../security";
import { getControlEvidenceModel } from "../../compliance/repositories/control-evidence.model";
import { getControlStatusModel } from "../../compliance/repositories/control-status.model";
import {
  documentReviewState,
  listReviewableDocuments,
  listVisibleRepositoryIds,
} from "../../document-management";
import { getDocumentTreeModel } from "../../document-management/repositories/document-tree.model";
import { resolveEntityLabels } from "../lib/resolve-entity-labels";
import { resolvePersonIdsByName } from "../lib/resolve-directory";
import { dmHref, dmSourceKey } from "./catalog";
import { getDocProfileModel, getKnowledgeSourceModel } from "./models";
import { KNOWLEDGE_STATUS_LABEL, type KnowledgeIndexStatus } from "./types";

type Doc = Record<string, unknown> & {
  _id: unknown;
  name?: string;
  reference?: string;
  status?: string;
  repositoryId?: string;
  parentNodeId?: string | null;
  createdOn?: Date;
  updatedOn?: Date | null;
  updatedAt?: Date;
  documentData?: {
    purpose?: string;
    owners?: string[];
    dvID?: number;
    threadId?: string;
    reviewDate?: Date | null;
    lastReviewedAt?: Date | null;
    lastReviewedBy?: string | null;
    conformance?: number;
    complianceTools?: string[];
    complianceLinks?: Array<{ toolkitId: string; clauseIds: string[] }>;
    applicableModules?: string[];
    authorisation?: Array<{ userId: string; status: string; handledOn?: Date | null }>;
    changeNote?: string;
    storageInfo?: { Name?: string };
    sourceModule?: string | null;
    sourceLabel?: string | null;
  } | null;
};

const today = () => new Date().toISOString().slice(0, 10);
const day = (d: Date | null | undefined) => (d ? new Date(d).toISOString().slice(0, 10) : null);

export type DocumentScope = {
  canRead: boolean;
  repositoryIds: string[];
};

export function createDocumentFacts(deps: { authorizer: Authorizer }) {
  // Read-only queries with dotted paths: a loosely typed handle.
  const Tree = () => getDocumentTreeModel() as unknown as Model<Record<string, unknown>>;
  const Controls = () => getControlStatusModel() as unknown as Model<Record<string, unknown>>;

  async function scope(identity: SecurityIdentity, organizationId: string): Promise<DocumentScope> {
    let canRead = false;
    try {
      canRead = await deps.authorizer.allow({
        identity,
        action: "read",
        resourceType: "document-management",
        organizationId,
      });
    } catch {
      canRead = false;
    }
    if (!canRead) return { canRead, repositoryIds: [] };
    return {
      canRead,
      repositoryIds: await listVisibleRepositoryIds(organizationId, identity.subjectId),
    };
  }

  const baseFilter = (organizationId: string, s: DocumentScope) => ({
    organizationId,
    deletedAt: null,
    type: "document",
    repositoryId: { $in: s.repositoryIds },
  });

  async function names(organizationId: string, ids: string[]): Promise<Map<string, string>> {
    return resolveEntityLabels(organizationId, ids.filter(Boolean));
  }

  /** Review date that applies: own, else the folder's (R13). */
  async function effectiveReviewDate(organizationId: string, doc: Doc): Promise<Date | null> {
    if (doc.documentData?.reviewDate) return new Date(doc.documentData.reviewDate);
    if (!doc.parentNodeId) return null;
    const folder = await Tree()
      .findOne(
        { _id: doc.parentNodeId, organizationId, type: "folder" },
        { "folderData.reviewDate": 1 }
      )
      .lean();
    const date = (folder as { folderData?: { reviewDate?: Date | null } } | null)?.folderData
      ?.reviewDate;
    return date ? new Date(date) : null;
  }

  function brief(doc: Doc, ownerNames: Map<string, string>) {
    const data = doc.documentData ?? {};
    return {
      reference: doc.reference ?? null,
      title: doc.name ?? "Document",
      version: data.dvID ?? null,
      status: doc.status ?? null,
      purpose: data.purpose ?? null,
      owners: (data.owners ?? []).map((id) => ownerNames.get(id.toLowerCase()) ?? "Unknown user"),
      updated: day(doc.updatedOn ?? doc.updatedAt ?? null),
      href: dmHref(doc.repositoryId ?? null, String(doc._id)),
      documentId: String(doc._id),
      repositoryId: doc.repositoryId ?? null,
    };
  }

  async function findDoc(
    organizationId: string,
    s: DocumentScope,
    input: { documentId?: string; reference?: string; title?: string }
  ): Promise<Doc | null> {
    const filter: Record<string, unknown> = baseFilter(organizationId, s);
    if (input.documentId) filter._id = input.documentId;
    else if (input.reference) filter.reference = input.reference.trim().toUpperCase();
    else if (input.title) {
      filter.name = { $regex: input.title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" };
      filter.status = "Published";
    } else return null;
    return (await Tree().findOne(filter).sort({ "documentData.dvID": -1 }).lean().catch(() => null)) as Doc | null;
  }

  return {
    scope,

    async getDocument(
      identity: SecurityIdentity,
      organizationId: string,
      input: { documentId?: string; reference?: string; title?: string }
    ) {
      const s = await scope(identity, organizationId);
      if (!s.canRead) return { status: "forbidden" as const };
      const doc = await findDoc(organizationId, s, input);
      if (!doc) return { status: "not_found" as const };
      const data = doc.documentData ?? {};
      const id = String(doc._id);

      const versions = data.threadId
        ? ((await Tree()
            .find(
              { ...baseFilter(organizationId, s), "documentData.threadId": data.threadId },
              { reference: 1, status: 1, "documentData.dvID": 1, "documentData.changeNote": 1, createdOn: 1, repositoryId: 1 }
            )
            .sort({ "documentData.dvID": -1 })
            .limit(10)
            .lean()) as Doc[])
        : [];
      const people = [
        ...(data.owners ?? []),
        ...(data.authorisation ?? []).map((a) => a.userId),
        data.lastReviewedBy ?? "",
      ];
      const labels = await names(organizationId, people);
      const name = (uid: string | null | undefined) =>
        uid ? (labels.get(uid.toLowerCase()) ?? "Unknown user") : null;
      const reviewDate = doc.status === "Published" ? await effectiveReviewDate(organizationId, doc) : null;

      const source = await getKnowledgeSourceModel()
        .findOne({ organizationId, sourceKey: dmSourceKey(id) })
        .lean();
      const profile = source
        ? await getDocProfileModel().findOne({ organizationId, sourceId: String(source._id) }).lean()
        : null;
      const readStatus = (source?.indexStatus ?? "pending") as KnowledgeIndexStatus;

      return {
        status: "ok" as const,
        document: {
          ...brief(doc, labels),
          fileName: data.storageInfo?.Name ?? null,
          standards: data.complianceTools ?? [],
          clauseLinks: (data.complianceLinks ?? []).map((l) => ({
            standard: l.toolkitId,
            clauses: (l.clauseIds ?? []).slice(0, 20),
          })),
          appliesToModules: data.applicableModules ?? [],
          approvals: (data.authorisation ?? []).map((a) => ({
            approver: name(a.userId),
            status: a.status,
            on: day(a.handledOn ?? null),
          })),
          review: {
            date: day(reviewDate),
            state: doc.status === "Published" ? documentReviewState(reviewDate, today()) : "none",
            lastReviewed: day(data.lastReviewedAt ?? null),
            lastReviewedBy: name(data.lastReviewedBy ?? null),
          },
          signatures:
            typeof data.conformance === "number" && data.conformance >= 0
              ? `${data.conformance}% of requested signatures collected`
              : "No signatures requested",
          changeNote: data.changeNote || null,
          createdFrom: data.sourceLabel || data.sourceModule || null,
          versions: versions.map((v) => ({
            reference: v.reference ?? null,
            version: v.documentData?.dvID ?? null,
            status: v.status === "Archived" ? "Superseded" : v.status,
            changeNote: v.documentData?.changeNote || null,
            created: day(v.createdOn ?? null),
          })),
          aliceCanRead: {
            status: readStatus,
            label: KNOWLEDGE_STATUS_LABEL[readStatus],
            reason: source?.statusReason ?? null,
            pages: source?.pageCount ?? null,
          },
          profile: profile
            ? {
                summary: profile.summary,
                keyPoints: profile.keyPoints,
                obligations: profile.obligations,
                rolesNamed: profile.rolesNamed,
                periods: profile.periods,
                definedTerms: profile.definedTerms,
              }
            : null,
        },
      };
    },

    async listDocuments(
      identity: SecurityIdentity,
      organizationId: string,
      input: {
        purpose?: string;
        status?: "Published" | "Pending" | "Archived" | "Rejected";
        standard?: string;
        ownerName?: string;
        reviewState?: "overdue" | "due-soon";
        pendingApproval?: boolean;
        updatedSinceDays?: number;
        limit?: number;
      }
    ) {
      const s = await scope(identity, organizationId);
      if (!s.canRead) return { status: "forbidden" as const, documents: [], total: 0 };
      const limit = Math.min(25, Math.max(1, input.limit ?? 10));
      const filter: Record<string, unknown> = baseFilter(organizationId, s);
      filter.status = input.pendingApproval ? "Pending" : (input.status ?? "Published");
      if (input.purpose) filter["documentData.purpose"] = input.purpose;
      if (input.standard) {
        filter["documentData.complianceTools"] = {
          $regex: input.standard.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
          $options: "i",
        };
      }
      if (input.updatedSinceDays) {
        filter.updatedAt = { $gte: new Date(Date.now() - input.updatedSinceDays * 86_400_000) };
      }
      let ownerMeta: Record<string, unknown> | undefined;
      if (input.ownerName) {
        const { ids } = await resolvePersonIdsByName(organizationId, input.ownerName);
        ownerMeta = { ownerMatches: ids.length };
        if (!ids.length) return { status: "zero_results" as const, documents: [], total: 0, meta: ownerMeta };
        filter["documentData.owners"] = { $in: ids };
      }
      if (input.reviewState) {
        const reviewed = await listReviewableDocuments(organizationId);
        const visible = new Set(s.repositoryIds);
        const t = today();
        const due = reviewed.filter(
          (r) =>
            visible.has(String(r.repositoryId)) &&
            documentReviewState(r.effectiveReviewDate, t) === input.reviewState
        );
        const dueDates = new Map(due.map((r) => [String(r._id), r.effectiveReviewDate]));
        filter._id = { $in: [...dueDates.keys()] };
        const docs = (await Tree().find(filter).limit(200).lean()) as Doc[];
        const total = docs.length;
        const labels = await names(organizationId, docs.flatMap((d) => d.documentData?.owners ?? []));
        const rows = docs
          .map((d) => ({ ...brief(d, labels), reviewDate: day(dueDates.get(String(d._id)) ?? null) }))
          .sort((a, b) => String(a.reviewDate).localeCompare(String(b.reviewDate)))
          .slice(0, limit);
        return { status: rows.length ? ("ok" as const) : ("zero_results" as const), documents: rows, total, meta: ownerMeta };
      }
      const [docs, total] = await Promise.all([
        Tree().find(filter).sort({ updatedAt: -1 }).limit(limit).lean() as Promise<Doc[]>,
        Tree().countDocuments(filter),
      ]);
      const labels = await names(
        organizationId,
        docs.flatMap((d) => [...(d.documentData?.owners ?? []), ...(d.documentData?.authorisation ?? []).map((a) => a.userId)])
      );
      const rows = docs.map((d) => ({
        ...brief(d, labels),
        ...(d.status === "Pending"
          ? {
              waitingFor: (d.documentData?.authorisation ?? [])
                .filter((a) => a.status === "Pending")
                .map((a) => labels.get(a.userId.toLowerCase()) ?? "Unknown user"),
            }
          : {}),
      }));
      return { status: rows.length ? ("ok" as const) : ("zero_results" as const), documents: rows, total, meta: ownerMeta };
    },

    async analytics(
      identity: SecurityIdentity,
      organizationId: string,
      kind:
        | "overview"
        | "review_health"
        | "approval_backlog"
        | "standard_coverage"
        | "signature_conformance"
        | "unreadable_files"
    ) {
      const s = await scope(identity, organizationId);
      if (!s.canRead) return { status: "forbidden" as const };
      const base = baseFilter(organizationId, s);

      if (kind === "overview") {
        const rows = await Tree().aggregate<{ _id: { status: string; purpose: string }; n: number }>([
          { $match: base },
          { $group: { _id: { status: "$status", purpose: "$documentData.purpose" }, n: { $sum: 1 } } },
        ]);
        const byStatus: Record<string, number> = {};
        const publishedByPurpose: Record<string, number> = {};
        for (const r of rows) {
          byStatus[r._id.status] = (byStatus[r._id.status] ?? 0) + r.n;
          if (r._id.status === "Published") {
            publishedByPurpose[r._id.purpose ?? "Document"] = (publishedByPurpose[r._id.purpose ?? "Document"] ?? 0) + r.n;
          }
        }
        const read = await readability(organizationId, s);
        return { status: "ok" as const, kind, byStatus, publishedByPurpose, aliceCanRead: read };
      }

      if (kind === "review_health") {
        const reviewed = await listReviewableDocuments(organizationId);
        const visible = new Set(s.repositoryIds);
        const t = today();
        const rows = reviewed
          .filter((r) => visible.has(String(r.repositoryId)))
          .map((r) => ({ r, state: documentReviewState(r.effectiveReviewDate, t) }));
        const overdue = rows.filter((x) => x.state === "overdue");
        const dueSoon = rows.filter((x) => x.state === "due-soon");
        const published = await Tree().countDocuments({ ...base, status: "Published" });
        const ids = [...overdue, ...dueSoon].map((x) => String(x.r._id));
        const refs = new Map(
          ((await Tree().find({ _id: { $in: ids } }, { reference: 1 }).lean()) as Doc[]).map((d) => [String(d._id), d.reference])
        );
        const show = (x: (typeof rows)[number]) => ({
          documentId: String(x.r._id),
          reference: refs.get(String(x.r._id)) ?? null,
          title: x.r.name,
          reviewDate: day(x.r.effectiveReviewDate),
          href: dmHref(String(x.r.repositoryId), String(x.r._id)),
        });
        return {
          status: "ok" as const,
          kind,
          publishedDocuments: published,
          withReviewDate: rows.length,
          withoutReviewDate: Math.max(0, published - rows.length),
          overdueCount: overdue.length,
          dueSoonCount: dueSoon.length,
          overdue: overdue
            .sort((a, b) => a.r.effectiveReviewDate.getTime() - b.r.effectiveReviewDate.getTime())
            .slice(0, 10)
            .map(show),
          dueSoon: dueSoon.slice(0, 10).map(show),
        };
      }

      if (kind === "approval_backlog") {
        const docs = (await Tree()
          .find({ ...base, status: "Pending" })
          .sort({ createdOn: 1 })
          .limit(50)
          .lean()) as Doc[];
        const labels = await names(organizationId, docs.flatMap((d) => (d.documentData?.authorisation ?? []).map((a) => a.userId)));
        return {
          status: "ok" as const,
          kind,
          pendingCount: docs.length,
          documents: docs.slice(0, 10).map((d) => ({
            ...brief(d, labels),
            waitingDays: d.createdOn ? Math.floor((Date.now() - new Date(d.createdOn).getTime()) / 86_400_000) : null,
            waitingFor: (d.documentData?.authorisation ?? [])
              .filter((a) => a.status === "Pending")
              .map((a) => labels.get(a.userId.toLowerCase()) ?? "Unknown user"),
          })),
        };
      }

      if (kind === "standard_coverage") {
        const rows = await Tree().aggregate<{ _id: string; n: number }>([
          { $match: { ...base, status: "Published" } },
          { $unwind: "$documentData.complianceTools" },
          { $group: { _id: "$documentData.complianceTools", n: { $sum: 1 } } },
          { $sort: { n: -1 } },
        ]);
        const clauses = await Tree().aggregate<{ _id: string; clauses: string[] }>([
          { $match: { ...base, status: "Published" } },
          { $unwind: "$documentData.complianceLinks" },
          { $unwind: "$documentData.complianceLinks.clauseIds" },
          { $group: { _id: "$documentData.complianceLinks.toolkitId", clauses: { $addToSet: "$documentData.complianceLinks.clauseIds" } } },
        ]);
        return {
          status: "ok" as const,
          kind,
          documentsPerStandard: Object.fromEntries(rows.map((r) => [r._id, r.n])),
          clausesLinkedPerStandard: Object.fromEntries(clauses.map((c) => [c._id, c.clauses.length])),
        };
      }

      if (kind === "signature_conformance") {
        const docs = (await Tree()
          .find({ ...base, status: "Published", "documentData.conformance": { $gte: 0, $lt: 100 } })
          .sort({ "documentData.conformance": 1 })
          .limit(10)
          .lean()) as Doc[];
        const labels = await names(organizationId, docs.flatMap((d) => d.documentData?.owners ?? []));
        const total = await Tree().countDocuments({ ...base, status: "Published", "documentData.conformance": { $gte: 0, $lt: 100 } });
        return {
          status: "ok" as const,
          kind,
          incompleteCount: total,
          documents: docs.map((d) => ({ ...brief(d, labels), signedPercent: d.documentData?.conformance ?? null })),
        };
      }

      // unreadable_files
      const read = await readability(organizationId, s);
      return { status: "ok" as const, kind, ...read };
    },

    /**
     * Clauses of a standard the organisation selected that no published
     * document is linked to (and no evidence document either).
     */
    async clauseGaps(
      identity: SecurityIdentity,
      organizationId: string,
      input: { standard: string; limit?: number }
    ) {
      const s = await scope(identity, organizationId);
      if (!s.canRead) return { status: "forbidden" as const };
      let canCompliance = false;
      try {
        canCompliance = await deps.authorizer.allow({
          identity,
          action: "read",
          resourceType: "compliance",
          organizationId,
        });
      } catch {
        canCompliance = false;
      }
      if (!canCompliance) return { status: "forbidden" as const, reason: "compliance" };
      const toolkits = (await Controls().distinct("name", {
        organizationId,
        deletedAt: null,
      })) as string[];
      const wanted = input.standard.toLowerCase().replace(/[^a-z0-9]/g, "");
      const toolkit =
        toolkits.find((t) => t.toLowerCase().replace(/[^a-z0-9]/g, "") === wanted) ??
        toolkits.find((t) => t.toLowerCase().replace(/[^a-z0-9]/g, "").includes(wanted));
      if (!toolkit) {
        return { status: "zero_results" as const, reason: "standard_not_in_use", standardsInUse: toolkits };
      }
      const controls = (await Controls()
        .find(
          { organizationId, deletedAt: null, name: toolkit, selected: "Selected" },
          { clause: 1, title: 1, state: 1 }
        )
        .lean()) as unknown as Array<{ _id: unknown; clause: string; title: string; state: string }>;
      const linked = await Tree()
        .find(
          { ...baseFilter(organizationId, s), status: "Published", "documentData.complianceLinks.toolkitId": toolkit },
          { reference: 1, name: 1, "documentData.complianceLinks": 1 }
        )
        .lean();
      const covered = new Map<string, string[]>();
      for (const d of linked as Doc[]) {
        for (const link of d.documentData?.complianceLinks ?? []) {
          if (link.toolkitId !== toolkit) continue;
          for (const clause of link.clauseIds ?? []) {
            covered.set(clause, [...(covered.get(clause) ?? []), d.reference ?? d.name ?? "Document"]);
          }
        }
      }
      const controlIds = controls.map((c) => String(c._id));
      const evidenceDocs = await getControlEvidenceModel()
        .find(
          { organizationId, deletedAt: null, controlStatusId: { $in: controlIds }, relatedDocumentId: { $ne: null } },
          { controlStatusId: 1 }
        )
        .lean();
      const withEvidence = new Set(evidenceDocs.map((e) => String(e.controlStatusId)));
      const gaps = controls.filter((c) => !covered.has(c.clause) && !withEvidence.has(String(c._id)));
      const limit = Math.min(30, Math.max(1, input.limit ?? 15));
      return {
        status: "ok" as const,
        standard: toolkit,
        selectedClauses: controls.length,
        clausesWithDocuments: controls.length - gaps.length,
        gapCount: gaps.length,
        gaps: gaps
          .sort((a, b) => String(a.clause).localeCompare(String(b.clause), undefined, { numeric: true }))
          .slice(0, limit)
          .map((c) => ({ clause: c.clause, title: c.title, implementation: c.state })),
        note: "A gap means no published document is linked to the clause. Linked-but-outdated documents are not gaps.",
      };
    },
  };

  async function readability(organizationId: string, s: DocumentScope) {
    const rows = await getKnowledgeSourceModel().aggregate<{ _id: string; n: number }>([
      {
        $match: {
          organizationId,
          $or: [
            { kind: "dm_document", repositoryId: { $in: s.repositoryIds }, docStatus: "Published" },
            { kind: "attachment" },
          ],
        },
      },
      { $group: { _id: "$indexStatus", n: { $sum: 1 } } },
    ]);
    const counts = Object.fromEntries(rows.map((r) => [r._id, r.n])) as Record<string, number>;
    const unreadable = await getKnowledgeSourceModel()
      .find(
        {
          organizationId,
          kind: "dm_document",
          repositoryId: { $in: s.repositoryIds },
          docStatus: "Published",
          indexStatus: { $in: ["scan_unreadable", "unsupported", "too_large", "failed", "empty"] },
        },
        { reference: 1, title: 1, indexStatus: 1, statusReason: 1, href: 1, sourceRecordId: 1 }
      )
      .limit(10)
      .lean();
    return {
      counts,
      unreadableDocuments: unreadable.map((u) => ({
        documentId: u.sourceRecordId,
        reference: u.reference ?? null,
        title: u.title,
        why: KNOWLEDGE_STATUS_LABEL[u.indexStatus as KnowledgeIndexStatus] ?? u.indexStatus,
        href: u.href,
      })),
    };
  }
}

export type DocumentFacts = ReturnType<typeof createDocumentFacts>;
