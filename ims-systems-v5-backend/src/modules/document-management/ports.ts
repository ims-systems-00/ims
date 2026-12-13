/**
 * Cross-module ports for Document Management.
 */

import type { ByteRange, OpenedObject } from "../files/byte-range";
import type {
  DocumentFileMeta,
  EvidenceCandidate,
  EvidenceClassification,
  RegisterModuleDocumentInput,
  RegisterModuleDocumentResult,
} from "./types";

/** Delete stored binaries when revising or hard-deleting documents. */
export type DocumentFilesPort = {
  deleteStoredFile(meta: DocumentFileMeta): Promise<void>;
  /**
   * Signed view/download URL for a stored file. Defaults: inline, 12 hours
   * (e-mailed links); browser endpoints pass a short expiry.
   */
  createViewUrl(
    meta: DocumentFileMeta,
    options?: {
      disposition?: "inline" | "attachment";
      expiresInSeconds?: number;
    }
  ): Promise<string>;
  /** Read raw bytes of a stored file (signature stamping). */
  readStoredFile(meta: DocumentFileMeta): Promise<Buffer>;
  /**
   * Stream a stored file (optionally one byte range) so the API serves it
   * from its own origin. Throws StoredObjectNotFoundError /
   * RangeNotSatisfiableError from files/byte-range.
   */
  openStoredFile(meta: DocumentFileMeta, range?: ByteRange): Promise<OpenedObject>;
  /**
   * Whether the stored file is really there (false only when storage says it
   * is missing; other errors count as present). Optional: without it every
   * file is assumed present.
   */
  storedFileExists?(meta: DocumentFileMeta): Promise<boolean>;
  /** Store raw bytes and return their file metadata (signed copies). */
  writeStoredFile(input: {
    fileName: string;
    bucket: string;
    contentType: string;
    body: Buffer;
  }): Promise<DocumentFileMeta>;
};

export class NoOpDocumentFilesAdapter implements DocumentFilesPort {
  async deleteStoredFile(): Promise<void> {
    return;
  }
  async createViewUrl(): Promise<string> {
    throw new Error("File storage is not configured");
  }
  async readStoredFile(): Promise<Buffer> {
    throw new Error("File storage is not configured");
  }
  async openStoredFile(): Promise<OpenedObject> {
    throw new Error("File storage is not configured");
  }
  async writeStoredFile(): Promise<DocumentFileMeta> {
    throw new Error("File storage is not configured");
  }
}

/** Transactional email for share links and signature invitations. */
export type DocumentEmailPort = {
  sendDocumentEmail(input: {
    to: string[];
    subject: string;
    html: string;
    text?: string;
    organizationId?: string;
  }): Promise<void>;
};

export class NoOpDocumentEmailAdapter implements DocumentEmailPort {
  async sendDocumentEmail(): Promise<void> {
    return;
  }
}

/**
 * Organisation membership lookups for Super-Admin-gated cross-org copy.
 * Role values come from the Organisation module ("Super Admin", …).
 */
export type DocumentMembershipPort = {
  getRole(userId: string, organizationId: string): Promise<string | null>;
  listOrganizationIdsForUser(userId: string): Promise<string[]>;
};

export class NoOpDocumentMembershipAdapter
  implements DocumentMembershipPort
{
  async getRole(): Promise<string | null> {
    return null;
  }
  async listOrganizationIdsForUser(): Promise<string[]> {
    return [];
  }
}

/** Resolve authoriser emails for authorisation request mail. */
export type DocumentUsersPort = {
  findIdentitySummariesByIds(
    ids: string[]
  ): Promise<Array<{ id: string; name: string; email: string }>>;
};

export class NoOpDocumentUsersAdapter implements DocumentUsersPort {
  async findIdentitySummariesByIds(): Promise<
    Array<{ id: string; name: string; email: string }>
  > {
    return [];
  }
}

export type DocumentActivityPort = {
  record(input: {
    organizationId: string;
    moduleId: string;
    value: string;
    createdBy: string;
    threadId?: string;
  }): Promise<void>;
};

export class NoOpDocumentActivityAdapter implements DocumentActivityPort {
  async record(): Promise<void> {
    return;
  }
}

export type DocumentNotificationRecipient = {
  recipientUserId: string;
  title: string;
  message: string;
  referenceModuleId?: string;
  /** In-app path the notification opens, e.g. the document page. */
  href?: string;
};

export type DocumentNotificationPort = {
  notify(input: {
    organizationId: string;
    createdBy: string;
    recipients: DocumentNotificationRecipient[];
  }): Promise<void>;
};

export class NoOpDocumentNotificationAdapter
  implements DocumentNotificationPort
{
  async notify(): Promise<void> {
    return;
  }
}

/** Orgs + reminder offsets for the daily review reminder job. */
export type DocumentReviewReminderOrg = {
  id: string;
  name: string;
  documentReviewReminderOffsets: string[];
};

export type DocumentReviewReminderOrgPort = {
  listForReminders(): Promise<DocumentReviewReminderOrg[]>;
};

export class NoOpDocumentReviewReminderOrgAdapter
  implements DocumentReviewReminderOrgPort
{
  async listForReminders(): Promise<DocumentReviewReminderOrg[]> {
    return [];
  }
}

export type DocumentComplianceLinkPair = {
  toolkitId: string;
  clauseIds: string[];
};

/**
 * Select+implement clauses and attach this document as evidence.
 * Wired to Compliance in /api/v1 composition.
 */
export type DocumentComplianceLinkPort = {
  applyClauses(input: {
    organizationId: string;
    actorId: string;
    documentId: string;
    toolkitId: string;
    clauseIds: string[];
  }): Promise<{ appliedClauseIds: string[] }>;
  syncLinks(input: {
    organizationId: string;
    actorId: string;
    documentId: string;
    previousLinks: DocumentComplianceLinkPair[];
    nextLinks: DocumentComplianceLinkPair[];
  }): Promise<void>;
  clearLinks(input: {
    organizationId: string;
    documentId: string;
  }): Promise<void>;
};

export class NoOpDocumentComplianceLinkAdapter
  implements DocumentComplianceLinkPort
{
  async applyClauses(): Promise<{ appliedClauseIds: string[] }> {
    return { appliedClauseIds: [] };
  }
  async syncLinks(): Promise<void> {
    return;
  }
  async clearLinks(): Promise<void> {
    return;
  }
}

/**
 * Lets operational modules (training, inventory, supplier, tender) register
 * uploaded files as controlled Document Management nodes.
 */
export type DocumentModuleLibraryPort = {
  registerDocument(
    input: RegisterModuleDocumentInput
  ): Promise<RegisterModuleDocumentResult | null>;
};

export class NoOpDocumentModuleLibraryAdapter
  implements DocumentModuleLibraryPort
{
  async registerDocument(): Promise<RegisterModuleDocumentResult | null> {
    return null;
  }
}

/**
 * ALICE classification of existing documents into Relyable evidence types.
 * Returns null when ALICE is not configured or failed, so the service can
 * fall back to keyword rules.
 */
export type DocumentEvidenceClassifierPort = {
  classify(
    organizationId: string,
    candidates: EvidenceCandidate[]
  ): Promise<EvidenceClassification[] | null>;
};

export class NoOpDocumentEvidenceClassifierAdapter
  implements DocumentEvidenceClassifierPort
{
  async classify(): Promise<EvidenceClassification[] | null> {
    return null;
  }
}
