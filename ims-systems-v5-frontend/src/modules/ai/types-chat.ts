/**
 * Alice dual-surface chatbot types (float + page sidebar).
 */

export type AliceChatSurface = "float" | "sidebar";

export type AiChatSurfaceMode = "general" | "page";

export type AiChatModuleHint =
  | "risks"
  | "incidents"
  | "audits"
  | "documents"
  | "compliance"
  | "ofi"
  | "tasks"
  | "suppliers"
  | "customers"
  | "other";

export type AiChatPinnedRecord = {
  module: string;
  id: string;
  label?: string;
  href?: string;
};

export type AiChatPageContext = {
  pathname?: string;
  moduleHint?: AiChatModuleHint | string;
  selectedIds?: Array<{ module: string; id: string }>;
};

/** Where in a file a citation points (document passages only). */
export type AiCitationLocation = {
  kind: "document" | "attachment";
  version?: number | null;
  section?: string | null;
  page?: number | null;
  /** Attachments: the record the file is attached to, e.g. "Risk RK-004". */
  parentLabel?: string | null;
  fileName?: string | null;
};

export type AiChatCitation = {
  module: string;
  id: string;
  reference: string | null;
  title: string;
  href: string;
  cite?: AiCitationLocation | null;
};

export type AiChatProposalAction =
  | "create_task"
  | "create_ofi"
  | "mark_documents_reviewed"
  /** Risk / incident draft: opens the app's own form prefilled. */
  | "register_draft";

export type AliceRegisterDraftKind =
  | "raise_risk"
  | "report_incident"
  | "update_risk"
  | "update_incident"
  | "escalate"
  | "corrective_tasks";

/** One risk or incident draft from ALICE (backend registers/proposals.ts). */
export type AliceRegisterDraft = {
  kind: AliceRegisterDraftKind;
  module: "risks" | "incidents";
  record?: { id: string; reference: string; title: string; updatedAt: string | null; href: string };
  /** API-shaped values to prefill the form. */
  fields: Record<string, unknown>;
  /** Display names for ids in fields. */
  labels: Record<string, string>;
  changes: Array<{ field: string; label: string; before: string | null; after: string }>;
  reason?: string;
  warnings: string[];
  tasks?: Array<{ name: string; description?: string; assigneeId?: string; assigneeName?: string; dueDate: string }>;
};

/** One document in a mark_documents_reviewed proposal (exact ids, bound to the click). */
export type AiReviewProposalDocument = {
  documentId: string;
  repositoryId: string;
  reference: string | null;
  title: string;
  currentReviewDate: string | null;
  href: string;
};

/** What ALICE can do with one document's file. */
export type AiDocumentKnowledgeStatus = {
  enabled: boolean;
  status: "pending" | "indexed" | "scan_unreadable" | "unsupported" | "too_large" | "empty" | "failed";
  label: string;
  reason: string | null;
  pages: number | null;
  indexedAt: string | null;
};

/** Organisation-level document reading status (admin card). */
export type AiOrganisationKnowledgeStatus = {
  available: boolean;
  disabled: boolean;
  lastReconciledAt: string | null;
  documents: Partial<Record<AiDocumentKnowledgeStatus["status"], number>>;
  attachments: Partial<Record<AiDocumentKnowledgeStatus["status"], number>>;
  queue: { queued: number; running: number };
};

export type AiChatProposal = {
  action: AiChatProposalAction;
  payload: Record<string, unknown>;
};

export type AiChatMessage = {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  citations?: AiChatCitation[];
  proposals?: AiChatProposal[];
  createdAt?: string;
};

export type AiChatThreadSummary = {
  id: string;
  title: string;
  updatedAt: string;
  messageCount: number;
};

export type AiChatThread = {
  id: string;
  organizationId: string;
  userId: string;
  title: string;
  pinnedRecords: AiChatPinnedRecord[];
  messages: AiChatMessage[];
  createdAt: string;
  updatedAt: string;
};

export type StreamChatInput = {
  message: string;
  threadId?: string;
  surfaceMode?: AiChatSurfaceMode;
  pageContext?: AiChatPageContext;
  pinnedRecords?: AiChatPinnedRecord[];
  conversation?: Array<{ role: "user" | "assistant"; content: string }>;
};

export type ChatStreamEvent =
  | { type: "citations"; citations: AiChatCitation[] }
  | { type: "token"; text: string }
  | {
      type: "proposal";
      action: AiChatProposalAction;
      payload: Record<string, unknown>;
    }
  | {
      type: "done";
      threadId: string;
      messageId: string;
      citations: AiChatCitation[];
    }
  | { type: "error"; message: string };

export type StreamChatHandlers = {
  onEvent: (event: ChatStreamEvent) => void;
  signal?: AbortSignal;
};
