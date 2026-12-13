import { randomUUID } from "node:crypto";
import type { SecurityIdentity } from "../../../security";
import {
  AppError,
  ForbiddenError,
  UnauthorizedError,
  ValidationAppError,
} from "../../../shared";
import type { ObjectStoragePort } from "../ports";
import type {
  CreateUploadUrlInput,
  CreateUploadUrlResult,
  CreateViewUrlInput,
  CreateViewUrlResult,
  DeleteFileInput,
  DeleteFileResult,
} from "../types";

export type FilesServiceConfig = {
  enabled: boolean;
  /** When provider is memory, endpoints work without real AWS (tests / local). */
  provider: "s3" | "memory" | "local";
  nodeEnv: string;
  privateBucket: string;
  /** Production: `${organizationId}${bucketSuffix}`. */
  bucketSuffix: string;
  publicBucket: string;
  /**
   * Extra per-org bucket suffixes from V4 (e.g. `-ims-static-resources-bucket`).
   * View/delete of migrated documents is allowed for these org-scoped names.
   */
  legacyBucketSuffixes?: string[];
  uploadUrlTtlSeconds: number;
  viewUrlTtlSeconds: number;
  allowedPaths: string[];
  /** Max upload size in bytes. Defaults to 25 MiB when unset. */
  maxUploadBytes?: number;
};

export const DEFAULT_MAX_UPLOAD_BYTES = 26_214_400; // 25 MiB

/** Keys issued by createUploadUrl: `<uuid>[.<ext>]` — flat, no segments. */
const STORAGE_KEY_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(\.[A-Za-z0-9]{1,16})?$/i;

const CONTENT_TYPE_PATTERN = /^[\w.+-]+\/[\w.+-]+$/;

export type FilesServiceDeps = {
  storage: ObjectStoragePort;
  config: FilesServiceConfig;
};

export type FilesService = {
  createUploadUrl: (
    identity: SecurityIdentity | null | undefined,
    input: CreateUploadUrlInput
  ) => Promise<CreateUploadUrlResult>;
  createViewUrl: (
    identity: SecurityIdentity | null | undefined,
    input: CreateViewUrlInput
  ) => Promise<CreateViewUrlResult>;
  deleteFile: (
    identity: SecurityIdentity | null | undefined,
    input: DeleteFileInput
  ) => Promise<DeleteFileResult>;
};

function requireIdentity(identity: SecurityIdentity | null | undefined): {
  organizationId: string;
} {
  if (!identity?.subjectId) throw new UnauthorizedError();
  if (!identity.organizationId) {
    throw new ForbiddenError("Organisation context is required");
  }
  return { organizationId: identity.organizationId };
}

function assertFilesAvailable(config: FilesServiceConfig): void {
  if (config.enabled) return;
  // Tests / CI may run with FILES_ENABLED=false + FILES_PROVIDER=memory
  // (fake memory:// URLs). local|s3 require the master switch on — otherwise
  // uploads appear to succeed while bytes are never stored and preview fails.
  if (config.provider === "memory") return;
  throw new AppError({
    message:
      "File Handler is disabled. Set FILES_ENABLED=true and configure storage (S3 or local).",
    statusCode: 503,
    code: "FILES_DISABLED",
  });
}

function basename(fileName: string): string {
  const parts = fileName.replace(/\\/g, "/").split("/");
  return parts[parts.length - 1] || fileName;
}

function extensionOf(fileName: string): string {
  const base = basename(fileName);
  const idx = base.lastIndexOf(".");
  if (idx <= 0 || idx === base.length - 1) return "";
  return base.slice(idx + 1);
}

function buildStorageKey(originalFileName: string): string {
  const ext = extensionOf(originalFileName);
  return ext ? `${randomUUID()}.${ext}` : randomUUID();
}

function sanitizePath(pathValue: string | undefined): string | undefined {
  if (pathValue === undefined || pathValue === null) return undefined;
  const trimmed = decodeHeader(pathValue).trim().replace(/^\/+|\/+$/g, "");
  if (!trimmed) return undefined;
  if (trimmed.includes("..") || trimmed.includes("\\")) {
    throw new ValidationAppError("Invalid file path");
  }
  return trimmed;
}

function decodeHeader(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function resolvePrivateBucket(
  config: FilesServiceConfig,
  organizationId: string
): string {
  if (config.nodeEnv === "production" && config.bucketSuffix.trim()) {
    return `${organizationId}${config.bucketSuffix}`;
  }
  if (config.privateBucket.trim()) {
    return config.privateBucket.trim();
  }
  if (config.bucketSuffix.trim()) {
    return `${organizationId}${config.bucketSuffix}`;
  }
  // Memory provider needs a logical bucket name only — no AWS config required.
  if (config.provider === "memory") {
    return `ims-v5-memory-${organizationId}`;
  }
  if (config.provider === "local") {
    if (config.privateBucket.trim()) {
      return config.privateBucket.trim();
    }
    return `ims-v5-local-${organizationId}`;
  }
  throw new AppError({
    message:
      "Private storage bucket is not configured (AWS_PRIVATE_BUCKET / AWS_BUCKET_SUFFIX)",
    statusCode: 503,
    code: "FILES_MISCONFIGURED",
  });
}

function resolveUploadBucket(
  config: FilesServiceConfig,
  organizationId: string,
  publicBucket?: string | boolean
): string {
  const publicName = config.publicBucket.trim();
  if (publicBucket === true && publicName) {
    return publicName;
  }
  if (typeof publicBucket === "string") {
    const decoded = decodeHeader(publicBucket).trim();
    if (publicName && (decoded === publicName || decoded === "true")) {
      return publicName;
    }
  }
  return resolvePrivateBucket(config, organizationId);
}

function assertAllowedPath(
  config: FilesServiceConfig,
  pathValue: string | undefined
): void {
  if (!pathValue) return;
  if (config.allowedPaths.length === 0) return;
  if (!config.allowedPaths.includes(pathValue)) {
    throw new ValidationAppError(
      `File path "${pathValue}" is not in ALLOWED_FILE_PATHS`
    );
  }
}

/**
 * Logical bucket names this organisation has historically used across
 * provider switches (memory → local → shared S3 → per-org S3). Callers
 * may only mint signed URLs for these (plus the configured public bucket).
 */
export function collectAllowedBuckets(
  config: FilesServiceConfig,
  organizationId: string
): Set<string> {
  const allowed = new Set<string>();
  try {
    allowed.add(resolvePrivateBucket(config, organizationId));
  } catch {
    // Private bucket unconfigured — historical / public names may still apply.
  }
  if (config.publicBucket.trim()) allowed.add(config.publicBucket.trim());
  // Production-style org bucket — allow even outside production so files
  // uploaded under a staging/prod suffix remain viewable after env changes.
  if (config.bucketSuffix.trim()) {
    allowed.add(`${organizationId}${config.bucketSuffix.trim()}`);
  }
  // Local / memory logical buckets issued by resolvePrivateBucket when
  // FILES_PROVIDER was local|memory and AWS_PRIVATE_BUCKET was unset.
  allowed.add(`ims-v5-local-${organizationId}`);
  allowed.add(`ims-v5-memory-${organizationId}`);
  // V4 migrated documents keep `{orgId}-ims-static-resources-bucket` (etc.).
  for (const suffix of config.legacyBucketSuffixes ?? []) {
    const trimmed = suffix.trim();
    if (trimmed) allowed.add(`${organizationId}${trimmed}`);
  }
  return allowed;
}

function isEphemeralMemoryBucket(bucket: string, organizationId: string): boolean {
  return bucket === `ims-v5-memory-${organizationId}`;
}

/**
 * Buckets a caller may view/delete from: their own organisation bucket
 * (per-org in production, shared/private otherwise), historical org-scoped
 * local/memory names, plus the configured public bucket. Arbitrary
 * client-supplied buckets are rejected so a signed URL can never be
 * minted for another organisation's storage.
 */
function assertAllowedBucket(
  config: FilesServiceConfig,
  organizationId: string,
  bucket: string
): void {
  if (!collectAllowedBuckets(config, organizationId).has(bucket)) {
    throw new ForbiddenError(
      "File bucket does not belong to your organisation"
    );
  }
}

function assertRetrievableBucket(
  organizationId: string,
  bucket: string
): void {
  if (!isEphemeralMemoryBucket(bucket, organizationId)) return;
  throw new AppError({
    message:
      "This file was uploaded with ephemeral in-memory storage and is no longer available. Re-upload the document to preview it.",
    statusCode: 410,
    code: "FILES_EPHEMERAL_GONE",
  });
}

function assertValidStorageKey(key: string): void {
  if (!STORAGE_KEY_PATTERN.test(key)) {
    throw new ValidationAppError(
      "Invalid file key. Keys must be issued by the upload endpoint."
    );
  }
}

function sanitizeContentType(
  contentType: string | undefined
): string | undefined {
  if (!contentType) return undefined;
  const trimmed = decodeHeader(contentType).trim().toLowerCase();
  if (!trimmed) return undefined;
  if (!CONTENT_TYPE_PATTERN.test(trimmed)) {
    throw new ValidationAppError("Invalid file content type");
  }
  return trimmed;
}

function assertValidFileSize(
  config: FilesServiceConfig,
  fileSize: number | undefined
): number | undefined {
  if (fileSize === undefined || fileSize === null) return undefined;
  if (!Number.isInteger(fileSize) || fileSize <= 0) {
    throw new ValidationAppError("File size must be a positive integer");
  }
  const max = config.maxUploadBytes ?? DEFAULT_MAX_UPLOAD_BYTES;
  if (fileSize > max) {
    throw new ValidationAppError(
      `File exceeds the maximum upload size of ${max} bytes`
    );
  }
  return fileSize;
}

async function assertBucketAvailable(
  storage: ObjectStoragePort,
  bucket: string
): Promise<void> {
  if (!storage.assertBucketExists) return;
  try {
    await storage.assertBucketExists({ bucket });
  } catch (error) {
    throw new AppError({
      message: `File storage bucket "${bucket}" is not available. Ensure it has been provisioned (see docs/development/FILE_HANDLER_AWS.md).`,
      statusCode: 503,
      code: "FILES_BUCKET_UNAVAILABLE",
      cause: error,
    });
  }
}

export function createFilesService(deps: FilesServiceDeps): FilesService {
  const { storage, config } = deps;

  return {
    async createUploadUrl(identity, input) {
      assertFilesAvailable(config);
      const { organizationId } = requireIdentity(identity);

      const rawName = input.fileName?.trim();
      if (!rawName) {
        throw new ValidationAppError(
          "File name is required (x-file-key header)"
        );
      }

      const originalName = basename(decodeHeader(rawName));
      if (!originalName) {
        throw new ValidationAppError("A valid file name is required");
      }

      const pathValue = sanitizePath(input.path);
      assertAllowedPath(config, pathValue);

      const bucket = resolveUploadBucket(
        config,
        organizationId,
        input.publicBucket
      );
      const key = buildStorageKey(originalName);
      const expiresInSeconds = config.uploadUrlTtlSeconds;
      const contentType = sanitizeContentType(input.contentType);
      const contentLength = assertValidFileSize(config, input.fileSize);

      await assertBucketAvailable(storage, bucket);

      const url = await storage.createUploadUrl({
        bucket,
        key,
        expiresInSeconds,
        contentType,
        contentLength,
      });

      return {
        url,
        uploadInformation: {
          Name: originalName,
          Key: key,
          key,
          Bucket: bucket,
        },
        expiresInSeconds,
      };
    },

    async createViewUrl(identity, input) {
      assertFilesAvailable(config);
      const { organizationId } = requireIdentity(identity);

      // No bucket: the organisation's private bucket, where record
      // attachments (OFI, tasks, customers) are uploaded.
      const bucket =
        decodeHeader(input.bucket ?? "").trim() ||
        resolvePrivateBucket(config, organizationId);
      const key = decodeHeader(input.key ?? "").trim();
      if (!key) {
        throw new ValidationAppError(
          "Bucket and key are required (x-file-bucket, x-file-key)"
        );
      }
      assertAllowedBucket(config, organizationId, bucket);
      assertRetrievableBucket(organizationId, bucket);
      assertValidStorageKey(key);

      // Prefer a filename that still has the object extension. Display
      // labels (no extension / unicode dashes) break PDF iframe preview
      // via unsafe Content-Disposition on signed URLs.
      const requestedName = input.fileName
        ? basename(decodeHeader(input.fileName))
        : undefined;
      const keyBase = basename(key);
      const requestedExt = requestedName ? extensionOf(requestedName) : "";
      const keyExt = extensionOf(keyBase);
      const fileName =
        requestedName && requestedExt
          ? requestedName
          : keyExt
            ? keyBase
            : requestedName;
      const expiresInSeconds = config.viewUrlTtlSeconds;

      const url = await storage.createViewUrl({
        bucket,
        key,
        expiresInSeconds,
        downloadFileName: fileName,
        // Inline unless a download was explicitly requested — an
        // attachment disposition forces downloads on every preview.
        disposition: input.disposition === "attachment" ? "attachment" : "inline",
      });

      return { url, expiresInSeconds };
    },

    async deleteFile(identity, input) {
      assertFilesAvailable(config);
      const { organizationId } = requireIdentity(identity);

      const key = decodeHeader(input.key ?? "").trim();
      if (!key) {
        throw new ValidationAppError(
          "File not deleted. Please attach file key."
        );
      }

      assertValidStorageKey(key);
      const bucket = input.bucket?.trim()
        ? decodeHeader(input.bucket).trim()
        : resolvePrivateBucket(config, organizationId);
      assertAllowedBucket(config, organizationId, bucket);
      assertRetrievableBucket(organizationId, bucket);

      await storage.deleteObject({ bucket, key });
      return { Bucket: bucket, Key: key };
    },
  };
}
