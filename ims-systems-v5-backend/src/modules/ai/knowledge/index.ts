/**
 * ALICE document knowledge: one object the AI module and the app wiring use.
 */

import type { RegisterScopePort } from "../registers/scope";
import type { Authorizer, SecurityIdentity } from "../../../security";
import type { AiGptPort } from "../ports";
import { attachmentModulesForPrefix, dmSourceKey } from "./catalog";
import { diffSentences, sourceText } from "./compare";
import { createDocumentFacts } from "./document-facts";
import { bumpIndexVersion, createKnowledgeIndexer, type KnowledgeLogger } from "./indexer";
import {
  getDocProfileModel,
  getKnowledgeChunkModel,
  getKnowledgeOrgStateModel,
  getKnowledgeSourceModel,
} from "./models";
import { createDocProfiler } from "./profiles";
import { createDocumentRetrieval, summarizeSource } from "./retrieval";
import { createKnowledgeRuntime } from "./runtime";
import {
  DM_SOURCE_MODULE,
  KNOWLEDGE_STATUS_LABEL,
  type AiEmbedderPort,
  type KnowledgeFileReader,
  type KnowledgeIndexStatus,
} from "./types";
import { createVectorCache } from "./vectors";

export type AliceKnowledgeConfig = {
  /** Off: nothing is read or sent to the model provider. */
  enabled: boolean;
  dailyEmbedTokenCap: number;
  dailyProfileCap: number;
  vectorCacheMb: number;
};

export type AliceKnowledgeDeps = {
  authorizer: Authorizer;
  /** Null when no embedding provider is configured: lexical search only. */
  embedder: AiEmbedderPort | null;
  /** Null when file storage is not configured: nothing can be indexed. */
  files: KnowledgeFileReader | null;
  /** Model for document profiles (cheap model). Null = no profiles. */
  profileGpt: AiGptPort | null;
  profileModel?: string;
  listOrganizationIds: () => Promise<string[]>;
  /** Unit scope for risk/incident/audit attachments; absent = all units. */
  recordScope?: RegisterScopePort;
  config: AliceKnowledgeConfig;
  logger?: KnowledgeLogger;
};

export type AliceKnowledge = ReturnType<typeof createAliceKnowledge>;

export function createAliceKnowledge(deps: AliceKnowledgeDeps) {
  const { config } = deps;
  const vectors = deps.embedder
    ? createVectorCache({
        maxBytes: Math.max(16, config.vectorCacheMb) * 1024 * 1024,
        dims: deps.embedder.dims,
      })
    : null;
  const retrieval = createDocumentRetrieval({
    authorizer: deps.authorizer,
    embedder: deps.embedder,
    vectors,
    ...(deps.recordScope ? { recordScope: deps.recordScope } : {}),
  });
  const facts = createDocumentFacts({ authorizer: deps.authorizer });
  const profiler = deps.profileGpt
    ? createDocProfiler({
        gpt: deps.profileGpt,
        model: deps.profileModel,
        dailyCap: config.dailyProfileCap,
      })
    : null;

  const canIndex = Boolean(config.enabled && deps.embedder && deps.files);
  const indexer =
    canIndex && deps.embedder && deps.files
      ? createKnowledgeIndexer({
          embedder: deps.embedder,
          files: deps.files,
          dailyEmbedTokenCap: config.dailyEmbedTokenCap,
          logger: deps.logger,
          onIndexed: ({ organizationId, sourceId, kind, docStatus }) => {
            vectors?.invalidate(organizationId);
            if (profiler && kind === "dm_document" && docStatus === "Published") {
              void profiler.build(organizationId, sourceId).catch((err) =>
                deps.logger?.warn?.({ err, organizationId, sourceId }, "alice.knowledge.profile_failed")
              );
            }
          },
        })
      : null;
  const runtime = indexer
    ? createKnowledgeRuntime({
        indexer,
        listOrganizationIds: deps.listOrganizationIds,
        logger: deps.logger,
      })
    : null;

  return {
    enabled: canIndex,
    retrieval,
    facts,
    runtime,
    indexer,

    /** A Document Management node was created/changed/deleted. */
    documentChanged(organizationId: string, nodeId: string) {
      runtime?.documentChanged(organizationId, nodeId);
    },

    /** record.changed from the event bus (module mount prefix). */
    recordChanged(event: { organizationId: string; module: string }) {
      if (!runtime) return;
      const prefix = event.module;
      if (prefix.startsWith("document")) {
        // Repository privacy / folder review dates: refresh DM metadata.
        runtime.scheduleReconcile(event.organizationId, { dm: true });
        return;
      }
      const modules = attachmentModulesForPrefix(prefix);
      if (modules.length) runtime.scheduleReconcile(event.organizationId, { modules });
    },

    /** What ALICE can do with one Document Management document. */
    async documentStatus(organizationId: string, nodeId: string) {
      const row = await getKnowledgeSourceModel()
        .findOne({ organizationId, sourceKey: dmSourceKey(nodeId) })
        .lean();
      const status = (row?.indexStatus ?? (canIndex ? "pending" : "unsupported")) as KnowledgeIndexStatus;
      return {
        enabled: canIndex,
        status,
        label: canIndex ? KNOWLEDGE_STATUS_LABEL[status] : "ALICE document reading is off",
        reason: row?.statusReason ?? null,
        pages: row?.pageCount ?? null,
        indexedAt: row?.indexedAt ?? null,
      };
    },

    /** Organisation-level counts for the admin card. */
    async organisationStatus(organizationId: string) {
      const rows = await getKnowledgeSourceModel().aggregate<{ _id: { kind: string; status: string }; n: number }>([
        { $match: { organizationId } },
        { $group: { _id: { kind: "$kind", status: "$indexStatus" }, n: { $sum: 1 } } },
      ]);
      const state = await getKnowledgeOrgStateModel().findOne({ organizationId }).lean();
      const counts: Record<string, Record<string, number>> = { dm_document: {}, attachment: {} };
      for (const r of rows) {
        counts[r._id.kind] = { ...(counts[r._id.kind] ?? {}), [r._id.status]: r.n };
      }
      return {
        available: canIndex,
        disabled: Boolean(state?.disabled),
        lastReconciledAt: state?.lastReconciledAt ?? null,
        documents: counts.dm_document,
        attachments: counts.attachment,
        queue: runtime?.stats() ?? { queued: 0, running: 0 },
      };
    },

    /** Turn reading on/off for an organisation. Off purges all indexed text. */
    async setEnabled(organizationId: string, enabled: boolean, actorId: string) {
      await getKnowledgeOrgStateModel().updateOne(
        { organizationId },
        {
          $set: enabled
            ? { disabled: false, disabledBy: null, disabledAt: null }
            : { disabled: true, disabledBy: actorId, disabledAt: new Date() },
        },
        { upsert: true }
      );
      if (!enabled) {
        await getKnowledgeChunkModel().deleteMany({ organizationId });
        await getDocProfileModel().deleteMany({ organizationId });
        await getKnowledgeSourceModel().deleteMany({ organizationId });
        await bumpIndexVersion(organizationId);
        vectors?.invalidate(organizationId);
      } else if (runtime) {
        void runtime.reconcileNow(organizationId).catch(() => undefined);
      }
    },

    /** Check every file for one organisation (admin action); failed files are tried again. */
    async reindex(organizationId: string) {
      if (!runtime) return { toIndex: 0 };
      await getKnowledgeSourceModel().updateMany(
        { organizationId, indexStatus: "failed" },
        { $set: { attempts: 0 } }
      );
      const result = await runtime.reconcileNow(organizationId);
      return { toIndex: result.toIndex.length };
    },

    /** Sentence diff between two versions of one document family. */
    async compareVersions(
      identity: SecurityIdentity,
      organizationId: string,
      input: { documentId?: string; reference?: string; fromVersion?: number; toVersion?: number }
    ) {
      const scope = await retrieval.scopeFor(identity, organizationId, {
        includeDrafts: true,
        includeSuperseded: true,
      });
      if (!scope.canReadDocuments) return { status: "forbidden" as const };
      const Sources = getKnowledgeSourceModel();
      const anchor = await Sources.findOne({
        organizationId,
        kind: "dm_document",
        ...(input.documentId ? { sourceKey: dmSourceKey(input.documentId) } : { reference: input.reference }),
      }).lean();
      if (!anchor?.threadId || !anchor.repositoryId || !scope.repositoryIds.has(anchor.repositoryId)) {
        return { status: "not_found" as const };
      }
      const family = (
        await Sources.find({
          organizationId,
          kind: "dm_document",
          threadId: anchor.threadId,
          sourceModule: DM_SOURCE_MODULE,
        }).lean()
      )
        .filter((s) => s.repositoryId && scope.repositoryIds.has(s.repositoryId))
        .sort((a, b) => (a.version ?? 0) - (b.version ?? 0));
      const pick = (v?: number) => (v == null ? undefined : family.find((s) => s.version === v));
      const to =
        pick(input.toVersion) ??
        family.find((s) => s.docStatus === "Published") ??
        family[family.length - 1];
      const from =
        pick(input.fromVersion) ??
        [...family].reverse().find((s) => (s.version ?? 0) < (to?.version ?? 0));
      if (!to || !from) {
        return {
          status: "zero_results" as const,
          reason: "Only one version of this document exists.",
          versions: family.map((s) => ({ version: s.version, status: s.docStatus })),
        };
      }
      const unreadable = [from, to].filter((s) => s.indexStatus !== "indexed");
      if (unreadable.length) {
        return {
          status: "unreadable" as const,
          versions: unreadable.map((s) => summarizeSource(s)),
        };
      }
      const diff = diffSentences(
        await sourceText(organizationId, String(from._id)),
        await sourceText(organizationId, String(to._id))
      );
      return {
        status: "ok" as const,
        from: summarizeSource(from),
        to: summarizeSource(to),
        ...diff,
      };
    },

    start() {
      runtime?.start();
    },
    stop() {
      runtime?.stop();
    },
  };
}

export type { AiEmbedderPort, KnowledgeFileReader, KnowledgePassage } from "./types";
export { createHashingEmbedder, createOpenAiEmbedder } from "../adapters/openai-embedder.adapter";
export { createKnowledgeFileReader } from "./file-reader";
