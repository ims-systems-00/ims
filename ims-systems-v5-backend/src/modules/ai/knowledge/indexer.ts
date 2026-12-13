/**
 * Index files for ALICE: read → checksum → extract → chunk → embed → store.
 * Idempotent per (source, checksum, embedding model). Reconcile compares
 * what the organisation has (catalogue) with what is indexed.
 */

import { createHash } from "node:crypto";
import {
  attachmentSourceKey,
  dmSourceKey,
  getDmSource,
  listAttachmentSources,
  listDmSources,
} from "./catalog";
import { chunkBlocks, estimateTokens } from "./chunker";
import { extractDocumentText } from "./extract";
import { detectDocumentInjection } from "./injection";
import {
  getDocProfileModel,
  getKnowledgeChunkModel,
  getKnowledgeOrgStateModel,
  getKnowledgeSourceModel,
  getKnowledgeUsageModel,
} from "./models";
import {
  DM_SOURCE_MODULE,
  KNOWLEDGE_ATTACHMENT_MODULES,
  type AiEmbedderPort,
  type KnowledgeAttachmentModule,
  type KnowledgeFileReader,
  type KnowledgeIndexStatus,
  type KnowledgeSourceSpec,
} from "./types";
import { encodeVector } from "./vectors";

/** Files over this size are not read (matches the 25 MiB upload cap). */
const MAX_FILE_BYTES = 26_214_400;
const MAX_ATTEMPTS = 3;

export type KnowledgeLogger = {
  info?: (obj: Record<string, unknown>, msg?: string) => void;
  warn?: (obj: Record<string, unknown>, msg?: string) => void;
};

export type KnowledgeIndexerDeps = {
  embedder: AiEmbedderPort;
  files: KnowledgeFileReader;
  /** Per-org daily embedding token cap (0 = unlimited). */
  dailyEmbedTokenCap: number;
  /** Called after a source's chunks change (cache invalidation, profiles). */
  onIndexed?: (input: {
    organizationId: string;
    sourceId: string;
    kind: string;
    docStatus: string | null;
  }) => void;
  logger?: KnowledgeLogger;
};

export type IndexOutcome =
  | { status: "indexed"; chunks: number; tokens: number }
  | { status: "unchanged" }
  | { status: "skipped"; reason: string }
  | { status: Exclude<KnowledgeIndexStatus, "indexed" | "pending">; reason: string };

export function utcDay(date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

export async function bumpIndexVersion(organizationId: string): Promise<number> {
  const row = await getKnowledgeOrgStateModel()
    .findOneAndUpdate(
      { organizationId },
      { $inc: { indexVersion: 1 } },
      { upsert: true, returnDocument: "after" }
    )
    .lean();
  return row?.indexVersion ?? 0;
}

export async function getIndexVersion(organizationId: string): Promise<number> {
  const row = await getKnowledgeOrgStateModel().findOne({ organizationId }).lean();
  return row?.indexVersion ?? 0;
}

export async function isKnowledgeDisabled(organizationId: string): Promise<boolean> {
  const row = await getKnowledgeOrgStateModel()
    .findOne({ organizationId }, { disabled: 1 })
    .lean();
  return Boolean(row?.disabled);
}

/** Reserve embedding tokens under the daily cap. False when over budget. */
export async function takeEmbedBudget(
  organizationId: string,
  tokens: number,
  cap: number
): Promise<boolean> {
  if (cap <= 0) return true;
  const Usage = getKnowledgeUsageModel();
  const day = utcDay();
  await Usage.updateOne(
    { organizationId, day },
    { $setOnInsert: { embedTokens: 0, profileCalls: 0 } },
    { upsert: true }
  );
  const res = await Usage.updateOne(
    { organizationId, day, embedTokens: { $lte: cap - tokens } },
    { $inc: { embedTokens: tokens } }
  );
  return res.modifiedCount === 1;
}

/** Header embedded and indexed with every chunk (contextual retrieval). */
export function contextHeaderFor(
  spec: Pick<
    KnowledgeSourceSpec,
    "kind" | "reference" | "title" | "version" | "purpose" | "docStatus" | "standards" | "parentLabel" | "fileName"
  >,
  sectionPath: string | null
): string {
  const parts: string[] =
    spec.kind === "dm_document"
      ? [
          [spec.reference, spec.title, spec.version ? `v${spec.version}` : null]
            .filter(Boolean)
            .join(" "),
          spec.purpose,
          spec.docStatus && spec.docStatus !== "Published"
            ? spec.docStatus === "Archived"
              ? "Superseded version"
              : spec.docStatus
            : null,
          spec.standards.length ? spec.standards.join(", ") : null,
        ].filter((p): p is string => Boolean(p))
      : [`Attachment "${spec.fileName}" on ${spec.parentLabel ?? "a record"}`];
  if (sectionPath) parts.push(`§ ${sectionPath}`);
  return parts.join(" · ");
}

function specFields(spec: KnowledgeSourceSpec) {
  return {
    kind: spec.kind,
    sourceModule: spec.sourceModule,
    sourceRecordId: spec.sourceRecordId,
    attachmentId: spec.attachmentId,
    fileName: spec.fileName,
    fileKey: spec.fileKey,
    bucket: spec.bucket,
    title: spec.title,
    reference: spec.reference,
    href: spec.href,
    parentLabel: spec.parentLabel,
    repositoryId: spec.repositoryId,
    threadId: spec.threadId,
    version: spec.version,
    docStatus: spec.docStatus,
    purpose: spec.purpose,
    standards: spec.standards,
  };
}

export type KnowledgeIndexer = ReturnType<typeof createKnowledgeIndexer>;

export function createKnowledgeIndexer(deps: KnowledgeIndexerDeps) {
  const Sources = getKnowledgeSourceModel();
  const Chunks = getKnowledgeChunkModel();

  /**
   * Record what the catalogue says about a file. Returns true when its bytes
   * need (re)reading. Metadata-only changes (status, repository) are copied
   * onto existing chunks without re-embedding.
   */
  async function upsertSpec(
    organizationId: string,
    spec: KnowledgeSourceSpec
  ): Promise<{ sourceId: string; needsIndex: boolean }> {
    const existing = await Sources.findOne({
      organizationId,
      sourceKey: spec.sourceKey,
    }).lean();
    if (!existing) {
      const created = await Sources.create({
        organizationId,
        sourceKey: spec.sourceKey,
        ...specFields(spec),
        indexStatus: "pending",
      });
      return { sourceId: String(created._id), needsIndex: true };
    }
    const sourceId = String(existing._id);
    const fileChanged = existing.fileKey !== spec.fileKey;
    const metaChanged =
      existing.docStatus !== spec.docStatus ||
      existing.repositoryId !== spec.repositoryId ||
      existing.purpose !== spec.purpose ||
      existing.title !== spec.title ||
      existing.version !== spec.version ||
      existing.parentLabel !== spec.parentLabel;
    await Sources.updateOne(
      { _id: existing._id, organizationId },
      {
        $set: {
          ...specFields(spec),
          ...(fileChanged ? { indexStatus: "pending", attempts: 0 } : {}),
        },
      }
    );
    if (metaChanged && !fileChanged && existing.indexStatus === "indexed") {
      // Permission/filter fields live on chunks too; headers name the status.
      const chunks = await Chunks.find(
        { organizationId, sourceId },
        { _id: 1, sectionPath: 1 }
      ).lean();
      if (chunks.length) {
        await Chunks.bulkWrite(
          chunks.map((c) => ({
            updateOne: {
              filter: { _id: c._id, organizationId },
              update: {
                $set: {
                  docStatus: spec.docStatus,
                  repositoryId: spec.repositoryId,
                  purpose: spec.purpose,
                  contextHeader: contextHeaderFor(spec, c.sectionPath ?? null),
                },
              },
            },
          }))
        );
      }
      await bumpIndexVersion(organizationId);
    }
    const retry =
      existing.indexStatus === "failed" && (existing.attempts ?? 0) < MAX_ATTEMPTS;
    return {
      sourceId,
      needsIndex:
        fileChanged ||
        existing.indexStatus === "pending" ||
        retry ||
        (existing.indexStatus === "indexed" &&
          existing.embeddingModel !== deps.embedder.model),
    };
  }

  async function removeSource(organizationId: string, sourceKey: string): Promise<boolean> {
    const existing = await Sources.findOne({ organizationId, sourceKey }, { _id: 1 }).lean();
    if (!existing) return false;
    const sourceId = String(existing._id);
    await Chunks.deleteMany({ organizationId, sourceId });
    await getDocProfileModel().deleteMany({ organizationId, sourceId });
    await Sources.deleteOne({ _id: existing._id, organizationId });
    await bumpIndexVersion(organizationId);
    return true;
  }

  async function setStatus(
    organizationId: string,
    sourceId: string,
    status: KnowledgeIndexStatus,
    reason: string | null,
    extra: Record<string, unknown> = {}
  ) {
    await Sources.updateOne(
      { _id: sourceId, organizationId },
      { $set: { indexStatus: status, statusReason: reason, ...extra } }
    );
  }

  async function indexSource(
    organizationId: string,
    sourceKey: string,
    signal?: AbortSignal
  ): Promise<IndexOutcome> {
    if (await isKnowledgeDisabled(organizationId)) {
      return { status: "skipped", reason: "ALICE document reading is off for this organisation." };
    }
    const source = await Sources.findOne({ organizationId, sourceKey }).lean();
    if (!source) return { status: "skipped", reason: "Source no longer exists." };
    const sourceId = String(source._id);

    let bytes: Buffer;
    try {
      bytes = await deps.files.read({
        organizationId,
        bucket: source.bucket ?? null,
        key: source.fileKey,
        fileName: source.fileName ?? "",
      });
    } catch (err) {
      const reason = err instanceof Error ? err.message.slice(0, 300) : "Could not read the file.";
      await setStatus(organizationId, sourceId, "failed", reason, {
        attempts: (source.attempts ?? 0) + 1,
      });
      return { status: "failed", reason };
    }
    if (bytes.byteLength > MAX_FILE_BYTES) {
      const reason = "The file is over 25 MB.";
      await Chunks.deleteMany({ organizationId, sourceId });
      await setStatus(organizationId, sourceId, "too_large", reason);
      return { status: "too_large", reason };
    }

    const checksum = createHash("sha256").update(bytes).digest("hex");
    if (
      source.indexStatus === "indexed" &&
      source.checksum === checksum &&
      source.embeddingModel === deps.embedder.model
    ) {
      return { status: "unchanged" };
    }

    const extracted = await extractDocumentText(source.fileName || source.fileKey, bytes);
    if (extracted.status !== "ok") {
      await Chunks.deleteMany({ organizationId, sourceId });
      await setStatus(organizationId, sourceId, extracted.status, extracted.reason, {
        checksum,
        chunkCount: 0,
        indexedAt: new Date(),
        attempts: extracted.status === "failed" ? (source.attempts ?? 0) + 1 : 0,
      });
      await bumpIndexVersion(organizationId);
      return { status: extracted.status, reason: extracted.reason };
    }

    const drafts = chunkBlocks(extracted.blocks);
    const spec = {
      kind: source.kind as KnowledgeSourceSpec["kind"],
      reference: source.reference ?? null,
      title: source.title ?? "",
      version: source.version ?? null,
      purpose: source.purpose ?? null,
      docStatus: source.docStatus ?? null,
      standards: source.standards ?? [],
      parentLabel: source.parentLabel ?? null,
      fileName: source.fileName ?? "",
    };
    const headers = drafts.map((d) => contextHeaderFor(spec, d.sectionPath));
    const inputs = drafts.map((d, i) => `${headers[i]}\n${d.text}`);
    const estimate = inputs.reduce((n, t) => n + estimateTokens(t), 0);
    if (!(await takeEmbedBudget(organizationId, estimate, deps.dailyEmbedTokenCap))) {
      // Stays pending; the nightly reconcile picks it up tomorrow.
      await setStatus(organizationId, sourceId, "pending", "Daily reading limit reached; will continue tomorrow.");
      return { status: "skipped", reason: "daily_cap" };
    }

    let embedded: { vectors: Float32Array[]; tokens: number };
    try {
      embedded = await deps.embedder.embed(inputs, signal);
    } catch (err) {
      const reason = err instanceof Error ? err.message.slice(0, 300) : "Embedding failed.";
      await setStatus(organizationId, sourceId, "failed", reason, {
        attempts: (source.attempts ?? 0) + 1,
      });
      return { status: "failed", reason };
    }

    await Chunks.deleteMany({ organizationId, sourceId });
    if (drafts.length) {
      await Chunks.insertMany(
        drafts.map((d, i) => ({
          organizationId,
          sourceId,
          ord: d.ord,
          text: d.text,
          contextHeader: headers[i],
          sectionPath: d.sectionPath,
          pageFrom: d.pageFrom,
          pageTo: d.pageTo,
          embedding: embedded.vectors[i] ? encodeVector(embedded.vectors[i]!) : null,
          suspicious: detectDocumentInjection(d.text),
          kind: source.kind,
          sourceModule: source.sourceModule,
          repositoryId: source.repositoryId ?? null,
          docStatus: source.docStatus ?? null,
          purpose: source.purpose ?? null,
        })),
        { ordered: false }
      );
    }
    await setStatus(organizationId, sourceId, "indexed", null, {
      checksum,
      chunkCount: drafts.length,
      pageCount: extracted.pageCount,
      embeddingModel: deps.embedder.model,
      indexedAt: new Date(),
      attempts: 0,
    });
    await bumpIndexVersion(organizationId);
    deps.onIndexed?.({
      organizationId,
      sourceId,
      kind: source.kind,
      docStatus: source.docStatus ?? null,
    });
    deps.logger?.info?.(
      { organizationId, sourceKey, chunks: drafts.length, tokens: embedded.tokens },
      "alice.knowledge.indexed"
    );
    return { status: "indexed", chunks: drafts.length, tokens: embedded.tokens };
  }

  /**
   * Compare catalogue with index for an org (all, DM only, or some modules).
   * Returns source keys that need reading; removes files that are gone.
   */
  async function reconcile(
    organizationId: string,
    scope: { dm?: boolean; modules?: readonly KnowledgeAttachmentModule[] } = {
      dm: true,
      modules: KNOWLEDGE_ATTACHMENT_MODULES,
    }
  ): Promise<{ toIndex: string[]; removed: number; total: number }> {
    const desired: KnowledgeSourceSpec[] = [];
    if (scope.dm) desired.push(...(await listDmSources(organizationId)));
    if (scope.modules?.length) {
      desired.push(...(await listAttachmentSources(organizationId, scope.modules)));
    }
    const moduleFilter: string[] = [
      ...(scope.dm ? [DM_SOURCE_MODULE] : []),
      ...(scope.modules ?? []),
    ];
    const existing = await Sources.find(
      { organizationId, sourceModule: { $in: moduleFilter } },
      { sourceKey: 1 }
    ).lean();
    const wanted = new Set(desired.map((d) => d.sourceKey));
    let removed = 0;
    for (const row of existing) {
      if (!wanted.has(row.sourceKey)) {
        if (await removeSource(organizationId, row.sourceKey)) removed += 1;
      }
    }
    const toIndex: string[] = [];
    for (const spec of desired) {
      const { needsIndex } = await upsertSpec(organizationId, spec);
      if (needsIndex) toIndex.push(spec.sourceKey);
    }
    await getKnowledgeOrgStateModel().updateOne(
      { organizationId },
      { $set: { lastReconciledAt: new Date() } },
      { upsert: true }
    );
    return { toIndex, removed, total: desired.length };
  }

  /** One Document Management node changed (upload, version, status, delete). */
  async function syncDmNode(
    organizationId: string,
    nodeId: string
  ): Promise<{ toIndex: string[] }> {
    const spec = await getDmSource(organizationId, nodeId);
    if (!spec) {
      await removeSource(organizationId, dmSourceKey(nodeId));
      return { toIndex: [] };
    }
    const { needsIndex } = await upsertSpec(organizationId, spec);
    return { toIndex: needsIndex ? [spec.sourceKey] : [] };
  }

  return {
    upsertSpec,
    removeSource,
    indexSource,
    reconcile,
    syncDmNode,
    dmSourceKey,
    attachmentSourceKey,
  };
}
