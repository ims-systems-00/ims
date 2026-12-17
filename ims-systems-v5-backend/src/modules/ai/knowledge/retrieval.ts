/**
 * Permission-first hybrid retrieval over the organisation's documents.
 *
 * 1. Scope: what this user may read, the same rules as the UI (module read
 *    permission, repository privacy, current versions unless asked).
 * 2. Lexical: Mongo $text over chunk text + context headers.
 * 3. Vector: cosine over the org's in-memory matrix (scope applied first).
 * 4. Reciprocal-rank fusion, small boosts, at most 3 passages per file.
 */

import type { Authorizer, SecurityIdentity } from "../../../security";
import { listVisibleRepositoryIds } from "../../document-management";
import { fuseDocumentRanks } from "../lib/document-hybrid";
import { getAuditModel } from "../../audits/repositories/audit.model";
import { getOfiModel } from "../../ofi/repositories/ofi.model";
import { getIncidentModel } from "../../incidents/repositories/incident.model";
import { getRiskModel } from "../../risks/repositories/risk.model";
import { getManagementReviewModel } from "../../management-reviews/repositories/management-review.model";
import { getTaskModel } from "../../tasks/repositories/task.model";
import { resolveTaskAccess, withTaskVisibility } from "../../tasks/lib/visibility";
import {
  resolveRegisterScope,
  withPrivacyScope,
  withScope,
  type RegisterScope,
  type RegisterScopePort,
} from "../registers/scope";
import { getIndexVersion } from "./indexer";
import { getKnowledgeChunkModel, getKnowledgeSourceModel } from "./models";
import {
  DM_SOURCE_MODULE,
  KNOWLEDGE_ATTACHMENT_MODULES,
  type AiEmbedderPort,
  type KnowledgePassage,
} from "./types";
import { topK, type VectorCache, type VectorRow } from "./vectors";

export type RetrievalScope = {
  organizationId: string;
  canReadDocuments: boolean;
  attachmentModules: string[];
  repositoryIds: Set<string>;
  statuses: string[];
  /** Attachment sources on records outside the user's units. */
  hiddenSourceIds?: string[];
};

/** Record modules whose list view is limited to the user's units. */
const UNIT_SCOPED_RECORDS = {
  risks: getRiskModel,
  incidents: getIncidentModel,
  audits: getAuditModel,
  ofi: getOfiModel,
  // Privacy-scoped: a Business unit review's agenda and minutes stay in its unit.
  "management-reviews": getManagementReviewModel,
} as const;

/** The module's own visibility rule for one record module. */
function scopedFilter(module: string, filter: Record<string, unknown>, scope: RegisterScope): Record<string, unknown> {
  return module === "management-reviews" ? withPrivacyScope(filter, scope, "reviews") : withScope(filter, scope);
}

export type SearchOptions = {
  query: string;
  limit?: number;
  /** Ranking hint, not a filter: a wrong guess must not hide the answer. */
  purpose?: string;
  /** Filter; relaxed when it leaves nothing (see meta.relaxed). */
  standard?: string;
  sourceModules?: string[];
  includeAttachments?: boolean;
  includeDrafts?: boolean;
  includeSuperseded?: boolean;
  /** Restrict to these sources (e.g. "the policy we just discussed"). */
  sourceIds?: string[];
};

export type UnreadableMatch = {
  sourceId: string;
  reference: string | null;
  title: string;
  status: string;
  reason: string | null;
  href: string;
  parentLabel: string | null;
};

export type SearchResult = {
  passages: KnowledgePassage[];
  /** Files that match by name but ALICE cannot read (scans, old formats). */
  unreadable: UnreadableMatch[];
  meta: {
    lexicalHits: number;
    vectorHits: number;
    searchedModules: string[];
    statuses: string[];
    vector: boolean;
    /** Filters dropped because they left nothing, e.g. ["standard"]. */
    relaxed?: string[];
  };
};

const MAX_PER_SOURCE = 3;
const CANDIDATES = 40;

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

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Words worth matching in titles (drops stopwords / short words). */
const STOP = new Set(
  "the and for our what does how who when where which with from that this are was were have has into about your their there policy policies document documents procedure say says tell show find".split(
    " "
  )
);
export function queryTerms(query: string): string[] {
  return [
    ...new Set(
      (query.toLowerCase().match(/[a-z0-9][a-z0-9-]+/g) ?? []).filter(
        (w) => w.length > 2 && !STOP.has(w)
      )
    ),
  ].slice(0, 12);
}

export type DocumentRetrieval = ReturnType<typeof createDocumentRetrieval>;

export function createDocumentRetrieval(deps: {
  authorizer: Authorizer;
  embedder: AiEmbedderPort | null;
  vectors: VectorCache | null;
  /** Unit scope for risk/incident/audit attachments; absent = all units. */
  recordScope?: RegisterScopePort;
}) {
  const Chunks = getKnowledgeChunkModel();
  const Sources = getKnowledgeSourceModel();

  async function scopeFor(
    identity: SecurityIdentity,
    organizationId: string,
    opts: Pick<SearchOptions, "includeDrafts" | "includeSuperseded"> = {}
  ): Promise<RetrievalScope> {
    const [canReadDocuments, ...moduleReads] = await Promise.all([
      canRead(deps.authorizer, identity, DM_SOURCE_MODULE),
      ...KNOWLEDGE_ATTACHMENT_MODULES.map((m) => canRead(deps.authorizer, identity, m)),
    ]);
    const attachmentModules = KNOWLEDGE_ATTACHMENT_MODULES.filter((_, i) => moduleReads[i]);
    const repositoryIds = canReadDocuments
      ? new Set(await listVisibleRepositoryIds(organizationId, identity.subjectId))
      : new Set<string>();
    const statuses = [
      "Published",
      ...(opts.includeDrafts ? ["Pending"] : []),
      ...(opts.includeSuperseded ? ["Archived"] : []),
    ];
    const hiddenSourceIds = [
      ...(deps.recordScope ? await hiddenAttachmentSources(identity, organizationId, attachmentModules) : []),
      ...(attachmentModules.includes("tasks") ? await hiddenTaskSources(identity, organizationId) : []),
    ];
    return {
      organizationId,
      canReadDocuments,
      attachmentModules,
      repositoryIds,
      statuses,
      ...(hiddenSourceIds.length ? { hiddenSourceIds } : {}),
    };
  }

  /** Attachments whose parent record sits in a unit the user cannot see. */
  async function hiddenAttachmentSources(
    identity: SecurityIdentity,
    organizationId: string,
    attachmentModules: string[]
  ): Promise<string[]> {
    const unitScope = await resolveRegisterScope(deps.recordScope, identity, organizationId);
    if (unitScope.mode === "all") return [];
    const hidden: string[] = [];
    for (const [module, getModel] of Object.entries(UNIT_SCOPED_RECORDS)) {
      if (!attachmentModules.includes(module)) continue;
      const sources = await Sources.find(
        { organizationId, kind: "attachment", sourceModule: module },
        { _id: 1, sourceRecordId: 1 }
      ).lean();
      if (!sources.length) continue;
      const Model = getModel() as unknown as {
        distinct: (field: string, filter: Record<string, unknown>) => Promise<unknown[]>;
      };
      const visible = new Set(
        (
          await Model.distinct(
            "_id",
            scopedFilter(
              module,
              { organizationId, _id: { $in: [...new Set(sources.map((x) => x.sourceRecordId))] } },
              unitScope
            )
          )
        ).map(String)
      );
      for (const source of sources) {
        if (!visible.has(String(source.sourceRecordId))) hidden.push(String(source._id));
      }
    }
    return hidden;
  }

  /**
   * Task attachments the user cannot see: the tasks module shows a task only
   * to its creator and assignees, unless the user manages tasks.
   */
  async function hiddenTaskSources(identity: SecurityIdentity, organizationId: string): Promise<string[]> {
    const access = await resolveTaskAccess(deps.authorizer, identity);
    if (access.manage) return [];
    const sources = await Sources.find(
      { organizationId, kind: "attachment", sourceModule: "tasks" },
      { _id: 1, sourceRecordId: 1 }
    ).lean();
    if (!sources.length) return [];
    const visible = new Set(
      (
        await getTaskModel().distinct(
          "_id",
          withTaskVisibility(
            { organizationId, _id: { $in: [...new Set(sources.map((x) => x.sourceRecordId))] } },
            access
          )
        )
      ).map(String)
    );
    return sources.filter((x) => !visible.has(String(x.sourceRecordId))).map((x) => String(x._id));
  }

  /** Mongo filter for chunks/sources inside the scope. */
  function scopeFilter(
    scope: RetrievalScope,
    opts: SearchOptions,
    on: "chunks" | "sources" = "chunks"
  ): Record<string, unknown> | null {
    const wantModules = opts.sourceModules?.length ? new Set(opts.sourceModules) : null;
    const or: Record<string, unknown>[] = [];
    const wantDocs = !wantModules || wantModules.has(DM_SOURCE_MODULE) || wantModules.has("documents");
    if (scope.canReadDocuments && wantDocs && scope.repositoryIds.size) {
      or.push({
        kind: "dm_document",
        repositoryId: { $in: [...scope.repositoryIds] },
        docStatus: { $in: scope.statuses },
        ...(opts.purpose ? { purpose: opts.purpose } : {}),
      });
    }
    const attachmentModules = scope.attachmentModules.filter(
      (m) => !wantModules || wantModules.has(m)
    );
    if (opts.includeAttachments !== false && !opts.purpose && attachmentModules.length) {
      or.push({
        kind: "attachment",
        sourceModule: { $in: attachmentModules },
        ...(scope.hiddenSourceIds?.length
          ? { [on === "chunks" ? "sourceId" : "_id"]: { $nin: scope.hiddenSourceIds } }
          : {}),
      });
    }
    if (!or.length) return null;
    return { organizationId: scope.organizationId, $or: or };
  }

  function rowAllowed(scope: RetrievalScope, opts: SearchOptions) {
    const wantModules = opts.sourceModules?.length ? new Set(opts.sourceModules) : null;
    const statuses = new Set(scope.statuses);
    const attachmentModules = new Set(
      scope.attachmentModules.filter((m) => !wantModules || wantModules.has(m))
    );
    const hidden = new Set(scope.hiddenSourceIds ?? []);
    const wantDocs = !wantModules || wantModules.has(DM_SOURCE_MODULE) || wantModules.has("documents");
    return (row: VectorRow): boolean => {
      if (row.kind === "dm_document") {
        return (
          scope.canReadDocuments &&
          wantDocs &&
          row.repositoryId != null &&
          scope.repositoryIds.has(row.repositoryId) &&
          row.docStatus != null &&
          statuses.has(row.docStatus)
        );
      }
      return (
        opts.includeAttachments !== false &&
        !opts.purpose &&
        attachmentModules.has(row.sourceModule) &&
        !hidden.has(row.sourceId)
      );
    };
  }

  async function restrictSourceIds(
    organizationId: string,
    opts: SearchOptions
  ): Promise<Set<string> | null> {
    let ids: Set<string> | null = opts.sourceIds?.length ? new Set(opts.sourceIds) : null;
    if (opts.standard) {
      const rows = await Sources.find(
        {
          organizationId,
          standards: { $regex: escapeRegex(opts.standard), $options: "i" },
        },
        { _id: 1 }
      ).lean();
      const std = new Set(rows.map((r) => String(r._id)));
      ids = ids ? new Set([...ids].filter((id) => std.has(id))) : std;
    }
    return ids;
  }

  async function search(
    identity: SecurityIdentity,
    organizationId: string,
    input: SearchOptions
  ): Promise<SearchResult> {
    // Purpose only ranks: the model's guess of a document type ("Policy")
    // must not hide the answer that sits in a Process or SOP.
    const { purpose: preferPurpose, ...opts } = input;
    const result = await searchScoped(identity, organizationId, opts, preferPurpose);
    if (opts.standard && result.passages.length === 0) {
      const relaxed = await searchScoped(
        identity,
        organizationId,
        { ...opts, standard: undefined },
        preferPurpose
      );
      relaxed.meta.relaxed = ["standard"];
      return relaxed;
    }
    return result;
  }

  async function searchScoped(
    identity: SecurityIdentity,
    organizationId: string,
    opts: SearchOptions,
    preferPurpose: string | undefined
  ): Promise<SearchResult> {
    const limit = Math.min(10, Math.max(1, opts.limit ?? 6));
    const scope = await scopeFor(identity, organizationId, opts);
    const filter = scopeFilter(scope, opts);
    const searchedModules = [
      ...(scope.canReadDocuments ? [DM_SOURCE_MODULE] : []),
      ...(opts.includeAttachments === false ? [] : scope.attachmentModules),
    ];
    const empty: SearchResult = {
      passages: [],
      unreadable: [],
      meta: { lexicalHits: 0, vectorHits: 0, searchedModules, statuses: scope.statuses, vector: false },
    };
    if (!filter) return empty;
    const restrict = await restrictSourceIds(organizationId, opts);
    if (restrict && restrict.size === 0) return empty;
    const fullFilter = restrict
      ? { ...filter, sourceId: { $in: [...restrict] } }
      : filter;

    const query = opts.query.trim();
    // Lexical.
    const lexical = query
      ? await Chunks.find(
          { ...fullFilter, $text: { $search: query } },
          { _id: 1, score: { $meta: "textScore" } }
        )
          .sort({ score: { $meta: "textScore" } })
          .limit(CANDIDATES)
          .lean()
          .catch(() => [])
      : [];
    const lexicalIds = lexical.map((c) => String(c._id));

    // Vector.
    let vectorHits: Array<{ id: string; score: number }> = [];
    if (deps.embedder && deps.vectors && query) {
      try {
        const version = await getIndexVersion(organizationId);
        const matrix = await deps.vectors.get(organizationId, version);
        if (matrix.rows.length) {
          const { vectors } = await deps.embedder.embed([query]);
          const allow = rowAllowed(scope, opts);
          const hits = topK(matrix, vectors[0]!, CANDIDATES, (row) =>
            allow(row) && (!restrict || restrict.has(row.sourceId))
          );
          vectorHits = hits.map((h) => ({ id: h.row.chunkId, score: h.score }));
        }
      } catch {
        vectorHits = [];
      }
    }

    const fused = fuseDocumentRanks(lexicalIds, vectorHits);
    const unreadable = await findUnreadable(scope, opts, query);
    if (!fused.length) {
      return {
        ...empty,
        unreadable,
        meta: { ...empty.meta, vector: vectorHits.length > 0 },
      };
    }

    // Load candidates (re-check scope in the query: defence in depth).
    const candidateIds = fused.slice(0, CANDIDATES).map((f) => f.id);
    const chunks = await Chunks.find(
      { ...fullFilter, _id: { $in: candidateIds } },
      { embedding: 0 }
    ).lean();
    const byId = new Map(chunks.map((c) => [String(c._id), c]));
    const sourceIds = [...new Set(chunks.map((c) => c.sourceId))];
    const sources = await Sources.find({ organizationId, _id: { $in: sourceIds } }).lean();
    const sourceById = new Map(sources.map((s) => [String(s._id), s]));

    const terms = queryTerms(query);
    const scored = fused
      .map((f) => {
        const chunk = byId.get(f.id);
        const source = chunk ? sourceById.get(chunk.sourceId) : undefined;
        if (!chunk || !source) return null;
        const title = `${source.reference ?? ""} ${source.title ?? ""}`.toLowerCase();
        const titleHits = terms.filter((t) => title.includes(t)).length;
        let score = f.score + titleHits * 0.004;
        if (source.docStatus === "Published") score += 0.003;
        if (preferPurpose && source.purpose === preferPurpose) score += 0.004;
        if (chunk.suspicious) score -= 0.002;
        return { chunk, source, score };
      })
      .filter((row): row is NonNullable<typeof row> => row !== null)
      .sort((a, b) => b.score - a.score);

    const perSource = new Map<string, number>();
    const passages: KnowledgePassage[] = [];
    for (const { chunk, source, score } of scored) {
      const n = perSource.get(chunk.sourceId) ?? 0;
      if (n >= MAX_PER_SOURCE) continue;
      perSource.set(chunk.sourceId, n + 1);
      passages.push(toPassage(chunk, source, score));
      if (passages.length >= limit) break;
    }
    return {
      passages,
      unreadable,
      meta: {
        lexicalHits: lexicalIds.length,
        vectorHits: vectorHits.length,
        searchedModules,
        statuses: scope.statuses,
        vector: vectorHits.length > 0,
      },
    };
  }

  /** Files in scope whose name matches but ALICE cannot read. */
  async function findUnreadable(
    scope: RetrievalScope,
    opts: SearchOptions,
    query: string
  ): Promise<UnreadableMatch[]> {
    const terms = queryTerms(query);
    if (!terms.length) return [];
    const filter = scopeFilter(scope, opts, "sources");
    if (!filter) return [];
    const pattern = terms.map(escapeRegex).join("|");
    const rows = await Sources.find({
      ...filter,
      indexStatus: { $in: ["scan_unreadable", "unsupported", "too_large", "failed", "empty", "pending"] },
      $and: [
        {
          $or: [
            { title: { $regex: pattern, $options: "i" } },
            { reference: { $regex: pattern, $options: "i" } },
            { fileName: { $regex: pattern, $options: "i" } },
          ],
        },
      ],
    })
      .limit(5)
      .lean()
      .catch(() => []);
    return rows.map((s) => ({
      sourceId: String(s._id),
      reference: s.reference ?? null,
      title: s.title ?? s.fileName ?? "File",
      status: s.indexStatus,
      reason: s.statusReason ?? null,
      href: s.href ?? "",
      parentLabel: s.parentLabel ?? null,
    }));
  }

  /**
   * Read consecutive passages of one file the user may see: a section,
   * a page range, or around a passage. Capped for the prompt budget.
   */
  async function read(
    identity: SecurityIdentity,
    organizationId: string,
    input: {
      sourceId?: string;
      documentId?: string;
      reference?: string;
      section?: string;
      page?: number;
      aroundOrd?: number;
      maxChars?: number;
    }
  ): Promise<
    | { status: "ok"; source: SourceSummary; passages: KnowledgePassage[]; truncated: boolean }
    | { status: "not_found" | "forbidden" }
    | { status: "unreadable"; source: SourceSummary }
  > {
    const maxChars = Math.min(14_000, Math.max(1_000, input.maxChars ?? 10_000));
    const scope = await scopeFor(identity, organizationId, {
      includeDrafts: true,
      includeSuperseded: true,
    });
    const filter = scopeFilter(scope, { query: "", includeAttachments: true }, "sources");
    const lookup: Record<string, unknown> = { organizationId };
    if (input.sourceId) lookup._id = input.sourceId;
    else if (input.documentId) lookup.sourceKey = `dm:${input.documentId}`;
    else if (input.reference) lookup.reference = input.reference;
    else return { status: "not_found" };
    const candidates = await Sources.find(lookup).limit(20).lean().catch(() => []);
    if (!candidates.length) return { status: "not_found" };
    const visible = filter
      ? await Sources.find(
          { ...filter, _id: { $in: candidates.map((c) => c._id) } },
          { _id: 1 }
        ).lean()
      : [];
    const visibleIds = new Set(visible.map((v) => String(v._id)));
    const statusRank = (s: string | null | undefined) =>
      s === "Published" ? 0 : s === "Pending" ? 1 : s == null ? 0 : 2;
    const source = candidates
      .filter((c) => visibleIds.has(String(c._id)))
      .sort(
        (a, b) =>
          statusRank(a.docStatus) - statusRank(b.docStatus) ||
          (b.version ?? 0) - (a.version ?? 0)
      )[0];
    if (!source) return { status: "forbidden" };
    const summary = summarizeSource(source);
    if (source.indexStatus !== "indexed") return { status: "unreadable", source: summary };

    const sourceId = String(source._id);
    const chunks = await Chunks.find({ organizationId, sourceId }, { embedding: 0 })
      .sort({ ord: 1 })
      .lean();
    let selected = chunks;
    if (input.section) {
      const needle = input.section.toLowerCase().replace(/^§\s*/, "");
      const hit = chunks.filter((c) => (c.sectionPath ?? "").toLowerCase().includes(needle) || c.text.toLowerCase().includes(`## ${needle}`));
      if (hit.length) selected = hit;
    } else if (input.page != null) {
      const page = input.page;
      const hit = chunks.filter((c) => (c.pageFrom ?? 0) <= page && (c.pageTo ?? 0) >= page);
      if (hit.length) selected = hit;
    } else if (input.aroundOrd != null) {
      const ord = input.aroundOrd;
      selected = chunks.filter((c) => c.ord >= ord - 1 && c.ord <= ord + 1);
    }
    let used = 0;
    let truncated = false;
    const passages: KnowledgePassage[] = [];
    for (const c of selected) {
      if (used + c.text.length > maxChars && passages.length) {
        truncated = true;
        break;
      }
      used += c.text.length;
      passages.push(toPassage(c, source, 1));
    }
    return { status: "ok", source: summary, passages, truncated };
  }

  return { scopeFor, search, read };
}

type SourceRow = {
  _id: unknown;
  sourceKey: string;
  kind: string;
  sourceModule: string;
  sourceRecordId: string;
  reference?: string | null;
  title?: string | null;
  fileName?: string | null;
  version?: number | null;
  docStatus?: string | null;
  parentLabel?: string | null;
  href?: string | null;
  indexStatus: string;
  statusReason?: string | null;
  chunkCount?: number | null;
  pageCount?: number | null;
};

export type SourceSummary = {
  sourceId: string;
  reference: string | null;
  title: string;
  version: number | null;
  docStatus: string | null;
  parentLabel: string | null;
  href: string;
  indexStatus: string;
  statusReason: string | null;
  chunkCount: number;
  pageCount: number | null;
};

export function summarizeSource(s: SourceRow): SourceSummary {
  return {
    sourceId: String(s._id),
    reference: s.reference ?? null,
    title: s.title || s.fileName || "File",
    version: s.version ?? null,
    docStatus: s.docStatus ?? null,
    parentLabel: s.parentLabel ?? null,
    href: s.href ?? "",
    indexStatus: s.indexStatus,
    statusReason: s.statusReason ?? null,
    chunkCount: s.chunkCount ?? 0,
    pageCount: s.pageCount ?? null,
  };
}

function toPassage(
  chunk: {
    sourceId: string;
    ord: number;
    text: string;
    sectionPath?: string | null;
    pageFrom?: number | null;
    pageTo?: number | null;
    suspicious?: boolean | null;
  },
  source: SourceRow,
  score: number
): KnowledgePassage {
  return {
    sourceId: chunk.sourceId,
    sourceKey: source.sourceKey,
    kind: source.kind as KnowledgePassage["kind"],
    sourceModule: source.sourceModule,
    sourceRecordId: source.sourceRecordId,
    reference: source.reference ?? null,
    title: source.title || source.fileName || "File",
    version: source.version ?? null,
    docStatus: source.docStatus ?? null,
    parentLabel: source.parentLabel ?? null,
    sectionPath: chunk.sectionPath ?? null,
    pageFrom: chunk.pageFrom ?? null,
    pageTo: chunk.pageTo ?? null,
    ord: chunk.ord,
    text: chunk.text,
    href: source.href ?? "",
    score,
    suspicious: Boolean(chunk.suspicious),
  };
}
