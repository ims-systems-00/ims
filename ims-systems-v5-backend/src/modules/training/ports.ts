import type { DocumentModuleLibraryPort } from "../document-management";
import type { TrainingFileMeta } from "./types";

export type { DocumentModuleLibraryPort };

export type TrainingEmailPort = {
  send(input: {
    to: string[];
    subject: string;
    html: string;
    text?: string;
    organizationId?: string;
    /** Automated mail: batched into the recipient's one email per day. */
    automated?: boolean;
    /** Repeats of the same key are not emailed again. */
    dedupeKey?: string;
    attachments?: Array<{
      filename: string;
      content: Buffer | string;
      contentType?: string;
    }>;
  }): Promise<void>;
};

export class NoOpTrainingEmailAdapter implements TrainingEmailPort {
  async send(): Promise<void> {
    return;
  }
}

export type TrainingFilesPort = {
  createViewUrl(meta: TrainingFileMeta): Promise<string>;
  createSignedUpload(input: {
    organizationId: string;
    fileName: string;
    contentType?: string;
    fileSize?: number;
  }): Promise<{ url: string; storageInfo: TrainingFileMeta }>;
  /** Server-side write (course certificates). Null when storage cannot write from the server. */
  writeFile?(input: {
    organizationId: string;
    fileName: string;
    body: Buffer;
    contentType: string;
  }): Promise<TrainingFileMeta | null>;
};

export class NoOpTrainingFilesAdapter implements TrainingFilesPort {
  async createViewUrl(): Promise<string> {
    throw new Error("File storage is not configured");
  }
  async createSignedUpload(): Promise<{
    url: string;
    storageInfo: TrainingFileMeta;
  }> {
    throw new Error("File storage is not configured");
  }
}

export type TrainingOrgPort = {
  getOrganizationName(organizationId: string): Promise<string>;
};

export class NoOpTrainingOrgAdapter implements TrainingOrgPort {
  async getOrganizationName(): Promise<string> {
    return "Organisation";
  }
}

export type TrainingOrgMember = {
  userId: string;
  name: string;
  email: string;
  jobTitle?: string | null;
};

export type TrainingUsersPort = {
  listOrgMembers(organizationId: string): Promise<TrainingOrgMember[]>;
};

export class NoOpTrainingUsersAdapter implements TrainingUsersPort {
  async listOrgMembers(): Promise<TrainingOrgMember[]> {
    return [];
  }
}

export type TrainingNotificationPort = {
  notifyPerson(input: {
    organizationId: string;
    userId?: string;
    title: string;
    body: string;
  }): Promise<void>;
};

export class NoOpTrainingNotificationAdapter
  implements TrainingNotificationPort
{
  async notifyPerson(): Promise<void> {
    return;
  }
}

/**
 * ALICE for course content (Training Courses, Phase 5): one model call that
 * returns text, and reading the text of a course module's uploaded file.
 * Wired in the app from the AI module; absent, drafting questions is refused.
 */
export type TrainingAiPort = {
  generate(input: { system: string; prompt: string }): Promise<string>;
  readFileText(input: {
    organizationId: string;
    bucket: string | null;
    key: string;
    fileName: string;
  }): Promise<{ ok: true; text: string } | { ok: false; reason: string }>;
};

export {
  NoOpDocumentModuleLibraryAdapter as NoOpTrainingDocumentsAdapter,
} from "../document-management";
