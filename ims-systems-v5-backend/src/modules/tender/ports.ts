import type { SecurityIdentity } from "../../security";
import type { DocumentModuleLibraryPort } from "../document-management";
import type { LiveEvidence } from "./lib/live-facts";
import type { TenderFileMeta } from "./types";

export type { DocumentModuleLibraryPort };

export type TenderEmailPort = {
  send(input: {
    to: string[];
    cc?: string[];
    subject: string;
    html: string;
    text?: string;
    organizationId?: string;
    attachments?: Array<{
      filename: string;
      content: Buffer | string;
      contentType?: string;
    }>;
  }): Promise<void>;
};

export class NoOpTenderEmailAdapter implements TenderEmailPort {
  async send(): Promise<void> {
    return;
  }
}

export type TenderFilesPort = {
  createViewUrl(meta: TenderFileMeta): Promise<string>;
  createSignedUpload(input: {
    organizationId: string;
    fileName: string;
    contentType?: string;
    fileSize?: number;
  }): Promise<{ url: string; storageInfo: TenderFileMeta }>;
  /** Reads a stored file; refuses buckets outside the organisation. */
  downloadBytes?(
    organizationId: string,
    meta: TenderFileMeta
  ): Promise<Buffer>;
};

export class NoOpTenderFilesAdapter implements TenderFilesPort {
  async createViewUrl(): Promise<string> {
    throw new Error("File storage is not configured");
  }
  async createSignedUpload(): Promise<{
    url: string;
    storageInfo: TenderFileMeta;
  }> {
    throw new Error("File storage is not configured");
  }
}

export type TenderOrgPort = {
  getOrganizationName(organizationId: string): Promise<string>;
};

export class NoOpTenderOrgAdapter implements TenderOrgPort {
  async getOrganizationName(): Promise<string> {
    return "Organisation";
  }
}

export type TenderOrgMember = {
  userId: string;
  name: string;
  email: string;
  jobTitle?: string | null;
};

export type TenderUsersPort = {
  listOrgMembers(organizationId: string): Promise<TenderOrgMember[]>;
};

export class NoOpTenderUsersAdapter implements TenderUsersPort {
  async listOrgMembers(): Promise<TenderOrgMember[]> {
    return [];
  }
}

export type TenderNotificationPort = {
  notifyPerson(input: {
    organizationId: string;
    userId?: string;
    title: string;
    body: string;
  }): Promise<void>;
};

export class NoOpTenderNotificationAdapter implements TenderNotificationPort {
  async notifyPerson(): Promise<void> {
    return;
  }
}

/** Live figures from other modules, limited to what the user may read. */
export type TenderLiveEvidencePort = {
  load(
    organizationId: string,
    canRead: (resource: string) => Promise<boolean>
  ): Promise<LiveEvidence>;
};

/** Nothing was sent: email is off or the organisation is paused. */
export class TenderEmailNotSentError extends Error {}

export type TenderAliceTask =
  | "draft"
  | "extract"
  | "assess"
  | "summary"
  | "review"
  | "explain";

export type TenderAlicePort = {
  run(
    task: TenderAliceTask,
    input: Record<string, unknown>
  ): Promise<Record<string, unknown> | null>;
};

export class NoOpTenderAliceAdapter implements TenderAlicePort {
  async run(): Promise<Record<string, unknown> | null> {
    return null;
  }
}

/** v2 (N4): turns a bid gap into a task owned by someone. */
export type TenderTasksPort = {
  create(
    identity: SecurityIdentity,
    input: {
      name: string;
      description: string;
      dueDate?: Date;
      assigneeIds?: string[];
      source: { moduleType: "tender"; moduleId: string };
    }
  ): Promise<{ id: string; reference?: string }>;
};

/** v2 (N4): one exported or sent file, with the hash that proves its content. */
export type TenderExportedEvent = {
  organizationId: string;
  actor: { id: string; name: string };
  questionnaire: { id: string; title: string; buyer: string };
  file: { name: string; format: string; sha256: string };
};
