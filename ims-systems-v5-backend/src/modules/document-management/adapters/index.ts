import {
  isOrganisationPaused,
  withoutPausedOrganisations,
} from "../../organisation/adapters/organisation-pause";
import type { ActivitiesApplicationPort } from "../../activities";
import { getLocalObjectStorage } from "../../files/local-fallback-storage";
import type { ObjectStoragePort } from "../../files/ports";
import { StoredObjectNotFoundError } from "../../files/byte-range";
import type { NotificationsApplicationPort } from "../../notifications";
import type { EmailSystem } from "../../../infrastructure/queue/create-email-system";
import { createOrganisationMembershipRepository } from "../../organisation/repositories/organisation-membership.repository";
import { createOrganisationRepository } from "../../organisation/repositories/organisation.repository";
import { createUserRepository } from "../../users/repositories/user.repository";
import {
  ALICE_EVIDENCE_SYSTEM_PROMPT,
  buildAliceEvidencePrompt,
  parseAliceEvidenceReply,
} from "../lib/evidence-classify";
import type { EvidenceClassification } from "../types";
import type {
  DocumentActivityPort,
  DocumentEmailPort,
  DocumentEvidenceClassifierPort,
  DocumentFilesPort,
  DocumentMembershipPort,
  DocumentNotificationPort,
  DocumentReviewReminderOrgPort,
  DocumentUsersPort,
} from "../ports";

type ReadableStorage = ObjectStoragePort & {
  readObject?: (input: { bucket: string; key: string }) => Promise<Buffer>;
};

/**
 * Prefer direct disk/S3 reads over HTTP fetch of signed URLs.
 * Compose local signed URLs point at the host (`localhost`), which the
 * backend container cannot reach (ECONNREFUSED).
 */
async function readObjectBytes(
  storage: ObjectStoragePort,
  bucket: string,
  key: string
): Promise<Buffer> {
  const withRead = storage as ReadableStorage;
  if (typeof withRead.readObject === "function") {
    try {
      return await withRead.readObject({ bucket, key });
    } catch {
      // Non-local / unsupported bucket — fall through.
    }
  }

  const local = getLocalObjectStorage(storage);
  if (local) {
    try {
      return await local.readObject({ bucket, key });
    } catch {
      // Object may live in remote storage.
    }
  }

  const url = await storage.createViewUrl({
    bucket,
    key,
    expiresInSeconds: 600,
  });
  if (url.startsWith("memory://")) {
    throw new Error("Stored file bytes are not available (memory storage)");
  }
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Unable to read stored file (${response.status})`);
  }
  return Buffer.from(await response.arrayBuffer());
}

export function createDocumentMembershipAdapter(): DocumentMembershipPort {
  const memberships = createOrganisationMembershipRepository();
  return {
    async getRole(userId, organizationId) {
      if (await isOrganisationPaused(organizationId)) return null;
      const membership = await memberships.findByUserAndOrg(
        userId,
        organizationId
      );
      return membership?.role ?? null;
    },
    async listOrganizationIdsForUser(userId) {
      return withoutPausedOrganisations(
        await memberships.listOrganizationIdsForUser(userId)
      );
    },
  };
}

export function createDocumentUsersAdapter(): DocumentUsersPort {
  const users = createUserRepository();
  return {
    async findIdentitySummariesByIds(ids) {
      return users.findIdentitySummariesByIds(ids);
    },
  };
}

export function createDocumentEmailAdapter(
  email: EmailSystem | undefined
): DocumentEmailPort {
  return {
    async sendDocumentEmail(input) {
      if (!email) return;
      await email.sendTransactional({
        to: input.to,
        subject: input.subject,
        html: input.html,
        text: input.text,
        category: "transactional",
        organizationId: input.organizationId,
      });
    },
  };
}

export function createDocumentFilesAdapter(
  storage: ObjectStoragePort
): DocumentFilesPort {
  return {
    async openStoredFile(meta, range) {
      if (!storage.openObject) {
        throw new Error("File storage does not support streaming reads");
      }
      return storage.openObject({
        bucket: meta.Bucket,
        key: meta.Key || meta.key,
        range,
      });
    },

    async storedFileExists(meta) {
      const key = meta.Key || meta.key;
      if (!meta.Bucket || !key) return false;
      if (!storage.openObject) return true;
      try {
        // One byte is enough to prove it exists.
        const opened = await storage.openObject({
          bucket: meta.Bucket,
          key,
          range: { start: 0, end: 0 },
        });
        opened.body.destroy();
        return true;
      } catch (error) {
        if (error instanceof StoredObjectNotFoundError) return false;
        // Empty file, or a transient storage error: do not hide it.
        return true;
      }
    },

    async deleteStoredFile(meta) {
      await storage.deleteObject({
        bucket: meta.Bucket,
        key: meta.Key || meta.key,
      });
    },

    async createViewUrl(meta, options) {
      return storage.createViewUrl({
        bucket: meta.Bucket,
        key: meta.Key || meta.key,
        expiresInSeconds: options?.expiresInSeconds ?? 43_200,
        downloadFileName: meta.Name,
        // View links (share redirect, signed-copy email) must render in
        // the browser, not force a download.
        disposition: options?.disposition ?? "inline",
      });
    },

    async readStoredFile(meta) {
      return readObjectBytes(storage, meta.Bucket, meta.Key || meta.key);
    },

    async writeStoredFile(input) {
      const { randomUUID } = await import("node:crypto");
      const extIndex = input.fileName.lastIndexOf(".");
      const ext = extIndex > 0 ? input.fileName.slice(extIndex + 1) : "";
      const key = ext ? `${randomUUID()}.${ext}` : randomUUID();
      const meta = {
        Name: input.fileName,
        Key: key,
        key,
        Bucket: input.bucket,
      };
      // Write directly where the storage can: a signed upload URL may name a
      // browser-facing host (FILES_LOCAL_PUBLIC_BASE_URL) that the API
      // cannot reach from inside its container.
      if (storage.writeObject) {
        await storage.writeObject({
          bucket: input.bucket,
          key,
          body: input.body,
          contentType: input.contentType,
        });
        return meta;
      }
      const url = await storage.createUploadUrl({
        bucket: input.bucket,
        key,
        expiresInSeconds: 600,
        contentType: input.contentType,
        contentLength: input.body.byteLength,
      });
      if (url.startsWith("memory://")) {
        throw new Error("Stored file bytes are not available (memory storage)");
      }
      const response = await fetch(url, {
        method: "PUT",
        body: new Uint8Array(input.body),
        headers: { "Content-Type": input.contentType },
      });
      if (!response.ok) {
        throw new Error(`Unable to store file (${response.status})`);
      }
      return {
        Name: input.fileName,
        Key: key,
        key,
        Bucket: input.bucket,
      };
    },
  };
}

export function createDocumentActivityAdapter(
  activities: ActivitiesApplicationPort
): DocumentActivityPort {
  return {
    async record(input) {
      await activities.recordAutomated(input.organizationId, {
        moduleType: "documenttrees",
        moduleId: input.moduleId,
        value: input.value,
        createdBy: input.createdBy,
        metaInfo: input.threadId
          ? { threadId: input.threadId }
          : undefined,
      });
    },
  };
}

export function createDocumentNotificationAdapter(
  notifications: NotificationsApplicationPort
): DocumentNotificationPort {
  return {
    async notify(input) {
      await notifications.createForRecipients({
        organizationId: input.organizationId,
        createdBy: input.createdBy,
        recipients: input.recipients.map((recipient) => ({
          recipientUserId: recipient.recipientUserId,
          title: recipient.title,
          message: recipient.message,
          referenceType: "documents" as const,
          referenceModuleId: recipient.referenceModuleId,
          ...(recipient.href
            ? {
                screenIdentifier: "link",
                params: {
                  ...(recipient.referenceModuleId
                    ? { id: recipient.referenceModuleId }
                    : {}),
                  href: recipient.href,
                },
              }
            : { screenIdentifier: "document-repositories" }),
        })),
      });
    },
  };
}

export function createDocumentReviewReminderOrgAdapter(): DocumentReviewReminderOrgPort {
  const organisations = createOrganisationRepository();
  return {
    async listForReminders() {
      return organisations.listForDocumentReviewReminders();
    },
  };
}

/** Names per ALICE call: small enough for a reliable JSON reply. */
const ALICE_EVIDENCE_BATCH = 40;

/**
 * ALICE evidence classifier over the shared GPT port. Any failure (not
 * configured, bad JSON) yields null so the service falls back to rules.
 */
export function createDocumentEvidenceClassifierAdapter(
  generateText: (input: {
    prompt: string;
    systemInstructions: string;
  }) => Promise<string>
): DocumentEvidenceClassifierPort {
  return {
    async classify(_organizationId, candidates) {
      if (candidates.length === 0) return [];
      const out: EvidenceClassification[] = [];
      let answered = false;
      for (let i = 0; i < candidates.length; i += ALICE_EVIDENCE_BATCH) {
        const batch = candidates.slice(i, i + ALICE_EVIDENCE_BATCH);
        try {
          const raw = await generateText({
            prompt: buildAliceEvidencePrompt(batch),
            systemInstructions: ALICE_EVIDENCE_SYSTEM_PROMPT,
          });
          const rows = parseAliceEvidenceReply(
            raw,
            new Set(batch.map((c) => c.id))
          );
          if (rows.length > 0) answered = true;
          out.push(...rows);
        } catch {
          // Not configured or upstream error: stop, let rules take over.
          if (!answered) return null;
          break;
        }
      }
      return answered ? out : null;
    },
  };
}
