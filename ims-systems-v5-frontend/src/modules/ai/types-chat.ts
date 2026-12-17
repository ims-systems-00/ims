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
  | "inventory"
  | "training"
  | "legal_register"
  | "management_reviews"
  | "kpi_objectives"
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
  | "corrective_tasks"
  | "add_finding"
  | "set_finding_status"
  | "schedule_audit"
  | "raise_ofi"
  | "update_ofi"
  | "implement_ofi"
  | "record_check"
  | "asset_lifecycle"
  | "create_asset"
  | "update_asset"
  | "create_stock_item"
  | "update_stock_item"
  | "update_competent_persons"
  | "inspection_tasks"
  | "create_supplier"
  | "update_supplier"
  | "supplier_document"
  | "supplier_status"
  | "asl_settings"
  | "supplier_evaluation"
  | "supplier_chase"
  | "training_record"
  | "add_training_person"
  | "update_training_person"
  | "external_attendee"
  | "training_leaver"
  | "training_exemption"
  | "book_training_session"
  | "update_training_session"
  | "cancel_training_session"
  | "complete_training_session"
  | "create_training_course"
  | "update_training_course"
  | "update_training_role"
  | "training_settings"
  | "training_invite"
  | "create_legal_duty"
  | "update_legal_duty"
  | "legal_evidence"
  | "legal_review_interval"
  | "create_management_review"
  | "update_management_review"
  | "management_review_inputs"
  | "review_action_task"
  | "create_kpi_objective"
  | "update_kpi_objective"
  | "kpi_objective_measures"
  | "create_task"
  | "update_task"
  | "complete_task"
  | "nudge_task";

export type AliceDraftModule =
  | "risks"
  | "incidents"
  | "audits"
  | "ofi"
  | "inventory"
  | "suppliers"
  | "training"
  | "legal_register"
  | "management_reviews"
  | "kpi_objectives"
  | "tasks";

/**
 * One register draft from ALICE: risks and incidents (backend
 * registers/proposals.ts), audits, findings and OFIs (audit-proposals.ts).
 */
export type AliceRegisterDraft = {
  kind: AliceRegisterDraftKind;
  module: AliceDraftModule;
  record?: { id: string; reference: string | null; title: string; updatedAt: string | null; href: string };
  /** API-shaped values to prefill the form. */
  fields: Record<string, unknown>;
  /** Display names for ids in fields. */
  labels: Record<string, string>;
  changes: Array<{ field: string; label: string; before: string | null; after: string }>;
  reason?: string;
  warnings: string[];
  tasks?: Array<{
    name: string;
    description?: string;
    assigneeId?: string;
    assigneeName?: string;
    dueDate: string;
    /** Per-task source record (inventory inspection tasks: one asset each). */
    sourceId?: string;
    sourceRef?: string;
  }>;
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
