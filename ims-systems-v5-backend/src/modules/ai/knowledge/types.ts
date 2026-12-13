/**
 * ALICE document knowledge: what is indexed, how it is read back.
 */

export type KnowledgeSourceKind = "dm_document" | "attachment";

/** Why a file is (not) readable by ALICE. Shown to users and the model. */
export type KnowledgeIndexStatus =
  | "pending"
  | "indexed"
  | "scan_unreadable"
  | "unsupported"
  | "too_large"
  | "empty"
  | "failed";

export const KNOWLEDGE_STATUS_LABEL: Record<KnowledgeIndexStatus, string> = {
  pending: "Being read by ALICE",
  indexed: "ALICE can read this",
  scan_unreadable: "Scanned file: ALICE can't read its text",
  unsupported: "File type ALICE can't read",
  too_large: "Too large for ALICE to read",
  empty: "No text in this file",
  failed: "ALICE could not read this file",
};

/** Modules whose record attachments ALICE reads (permission = module read). */
export const KNOWLEDGE_ATTACHMENT_MODULES = [
  "risks",
  "incidents",
  "audits",
  "ofi",
  "tasks",
  "suppliers",
  "customers",
  "management-reviews",
  "compliance",
  "training",
] as const;
export type KnowledgeAttachmentModule =
  (typeof KNOWLEDGE_ATTACHMENT_MODULES)[number];

export const DM_SOURCE_MODULE = "document-management";

/** One file the catalogue says should be indexed. */
export type KnowledgeSourceSpec = {
  sourceKey: string;
  kind: KnowledgeSourceKind;
  /** Permission resource: document-management or the record's module. */
  sourceModule: string;
  sourceRecordId: string;
  attachmentId: string | null;
  fileName: string;
  fileKey: string;
  bucket: string | null;
  title: string;
  reference: string | null;
  href: string;
  /** Record the attachment sits on ("Risk RK-004 Fire in warehouse"). */
  parentLabel: string | null;
  // Document Management only.
  repositoryId: string | null;
  threadId: string | null;
  version: number | null;
  docStatus: string | null;
  purpose: string | null;
  standards: string[];
};

export type ExtractedBlock = {
  text: string;
  /** Heading level when this block is a heading (1 = top). */
  headingLevel?: number | null;
  page?: number | null;
  table?: boolean;
};

export type ExtractResult =
  | { status: "ok"; blocks: ExtractedBlock[]; pageCount: number | null }
  | {
      status: Exclude<KnowledgeIndexStatus, "indexed" | "pending">;
      reason: string;
    };

export type KnowledgeChunkDraft = {
  ord: number;
  text: string;
  sectionPath: string | null;
  pageFrom: number | null;
  pageTo: number | null;
};

/** Text → vectors. Implemented by OpenAI in production, hashing in tests. */
export type AiEmbedderPort = {
  model: string;
  dims: number;
  embed(
    texts: string[],
    signal?: AbortSignal
  ): Promise<{ vectors: Float32Array[]; tokens: number }>;
};

/** Reads stored file bytes for one organisation. */
export type KnowledgeFileReader = {
  read(input: {
    organizationId: string;
    bucket: string | null;
    key: string;
    fileName: string;
  }): Promise<Buffer>;
};

/** One passage returned to tools. */
export type KnowledgePassage = {
  sourceId: string;
  sourceKey: string;
  kind: KnowledgeSourceKind;
  sourceModule: string;
  sourceRecordId: string;
  reference: string | null;
  title: string;
  version: number | null;
  docStatus: string | null;
  parentLabel: string | null;
  sectionPath: string | null;
  pageFrom: number | null;
  pageTo: number | null;
  ord: number;
  text: string;
  href: string;
  score: number;
  suspicious: boolean;
};
