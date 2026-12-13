import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { Readable } from "node:stream";
import {
  RangeNotSatisfiableError,
  StoredObjectNotFoundError,
  toRangeHeader,
} from "../../modules/files/byte-range";
import { contentTypeForKey } from "../../modules/files/content-type";
import type { AppConfig } from "../../config";
import type { Logger } from "../logging/logger";
import {
  LocalWithLegacyS3FallbackStorage,
  S3WithLocalFallbackStorage,
} from "../../modules/files/local-fallback-storage";
import {
  createLocalObjectStorageAdapter,
  type LocalObjectStorageAdapter,
} from "../../modules/files/local-object-storage";
import {
  MemoryObjectStorageAdapter,
  type ObjectStoragePort,
} from "../../modules/files/ports";

export type CreateS3ClientOptions = {
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
};

export function createS3Client(options: CreateS3ClientOptions): S3Client {
  return new S3Client({
    region: options.region,
    credentials: {
      accessKeyId: options.accessKeyId,
      secretAccessKey: options.secretAccessKey,
    },
  });
}

/**
 * AWS S3 adapter for File Handler signed URLs + delete.
 */
export function createS3ObjectStorageAdapter(options: {
  client: S3Client;
  logger: Logger;
}): ObjectStoragePort {
  const { client, logger } = options;

  return {
    async assertBucketExists(input) {
      await client.send(new HeadBucketCommand({ Bucket: input.bucket }));
    },

    async createUploadUrl(input) {
      const url = await getSignedUrl(
        client,
        new PutObjectCommand({
          Bucket: input.bucket,
          Key: input.key,
          ...(input.contentType ? { ContentType: input.contentType } : {}),
          ...(input.contentLength !== undefined
            ? { ContentLength: input.contentLength }
            : {}),
        }),
        { expiresIn: input.expiresInSeconds }
      );
      logger.debug(
        { bucket: input.bucket, key: input.key },
        "Created S3 upload URL"
      );
      return url;
    },

    async createViewUrl(input) {
      const disposition = input.disposition ?? "inline";
      const fileName = input.downloadFileName?.replace(/"/g, "");
      const contentType = contentTypeForKey(input.key);
      const url = await getSignedUrl(
        client,
        new GetObjectCommand({
          Bucket: input.bucket,
          Key: input.key,
          // Inline by default: an "attachment" disposition makes the
          // browser download instead of rendering previews (PDF iframe).
          ResponseContentDisposition: fileName
            ? `${disposition}; filename="${fileName}"`
            : disposition,
          ...(contentType
            ? { ResponseContentType: contentType }
            : {}),
        }),
        { expiresIn: input.expiresInSeconds }
      );
      logger.debug(
        { bucket: input.bucket, key: input.key },
        "Created S3 view URL"
      );
      return url;
    },

    async openObject(input) {
      let result;
      try {
        result = await client.send(
          new GetObjectCommand({
            Bucket: input.bucket,
            Key: input.key,
            ...(input.range ? { Range: toRangeHeader(input.range) } : {}),
          })
        );
      } catch (error) {
        const e = error as {
          name?: string;
          Code?: string;
          $metadata?: { httpStatusCode?: number };
        };
        const status = e.$metadata?.httpStatusCode;
        if (e.name === "NoSuchKey" || e.Code === "NoSuchKey" || status === 404) {
          throw new StoredObjectNotFoundError();
        }
        if (e.name === "InvalidRange" || status === 416) {
          throw new RangeNotSatisfiableError(null);
        }
        throw error;
      }
      if (!result.Body) throw new StoredObjectNotFoundError();
      // "bytes 0-99/1234" when a range was served.
      const match = /^bytes (\d+)-(\d+)\/(\d+|\*)$/.exec(result.ContentRange ?? "");
      const contentLength = Number(result.ContentLength ?? 0);
      const range = match ? { start: Number(match[1]), end: Number(match[2]) } : null;
      const totalSize =
        match && match[3] !== "*" ? Number(match[3]) : contentLength;
      return {
        body: result.Body as Readable,
        contentLength,
        totalSize,
        range,
        contentType: contentTypeForKey(input.key) ?? result.ContentType,
      };
    },

    async writeObject(input) {
      await client.send(
        new PutObjectCommand({
          Bucket: input.bucket,
          Key: input.key,
          Body: input.body,
          ContentType: input.contentType ?? contentTypeForKey(input.key),
        })
      );
    },

    async deleteObject(input) {
      await client.send(
        new DeleteObjectCommand({
          Bucket: input.bucket,
          Key: input.key,
        })
      );
      logger.info(
        { bucket: input.bucket, key: input.key },
        "Deleted S3 object"
      );
    },
  };
}

function localObjectEndpoint(config: AppConfig): string {
  const base = config.FILES_LOCAL_PUBLIC_BASE_URL.trim();
  if (base) {
    return `${base.replace(/\/+$/, "")}/api/v1/files/local/object`;
  }
  return `http://127.0.0.1:${config.PORT}/api/v1/files/local/object`;
}

/**
 * Build the object-storage port from app config.
 * Uses the in-memory adapter when FILES_PROVIDER=memory or FILES_ENABLED=false.
 * When provider is s3, wraps with a local-disk fallback so historical
 * `ims-v5-local-*` uploads remain previewable after switching providers.
 */
export function createObjectStorageFromConfig(options: {
  config: AppConfig;
  logger: Logger;
}): ObjectStoragePort {
  const { config, logger } = options;

  if (!config.FILES_ENABLED) {
    return new MemoryObjectStorageAdapter();
  }

  if (config.FILES_PROVIDER === "memory") {
    return new MemoryObjectStorageAdapter();
  }

  const local = createLocalObjectStorageAdapter({
    rootDir: config.FILES_LOCAL_ROOT,
    objectEndpointUrl: localObjectEndpoint(config),
    signingSecret: config.FILES_LOCAL_SIGNING_SECRET,
  });

  if (config.FILES_PROVIDER === "local") {
    const legacyAccessKey =
      config.AWS_LEGACY_ACCESS_KEY_ID.trim() ||
      config.AWS_ACCESS_KEY_ID.trim();
    const legacySecret =
      config.AWS_LEGACY_SECRET_ACCESS_KEY.trim() ||
      config.AWS_SECRET_ACCESS_KEY.trim();
    const legacyRegion =
      config.AWS_LEGACY_REGION.trim() || config.AWS_REGION.trim() || "eu-west-2";
    const legacySuffixes = config.AWS_LEGACY_BUCKET_SUFFIXES ?? [];

    if (legacyAccessKey && legacySecret && legacySuffixes.length > 0) {
      const legacyClient = createS3Client({
        region: legacyRegion,
        accessKeyId: legacyAccessKey,
        secretAccessKey: legacySecret,
      });
      const legacyS3 = createS3ObjectStorageAdapter({
        client: legacyClient,
        logger,
      });
      logger.info(
        {
          rootDir: config.FILES_LOCAL_ROOT,
          legacySuffixes,
          legacyRegion,
        },
        "Using local disk file storage with S3 fallback for V4 legacy buckets"
      );
      return new LocalWithLegacyS3FallbackStorage(
        local,
        legacyS3,
        legacySuffixes
      );
    }

    logger.info(
      { rootDir: config.FILES_LOCAL_ROOT },
      "Using local disk file storage (demo / dev)"
    );
    return local;
  }

  const client = createS3Client({
    region: config.AWS_REGION,
    accessKeyId: config.AWS_ACCESS_KEY_ID,
    secretAccessKey: config.AWS_SECRET_ACCESS_KEY,
  });

  const s3 = createS3ObjectStorageAdapter({ client, logger });
  logger.info(
    { rootDir: config.FILES_LOCAL_ROOT },
    "Using S3 file storage with local-disk fallback for ims-v5-local-* buckets"
  );
  return new S3WithLocalFallbackStorage(s3, local);
}

export type { ObjectStoragePort, LocalObjectStorageAdapter };
export {
  S3WithLocalFallbackStorage,
  LocalWithLegacyS3FallbackStorage,
  getLocalObjectStorage,
} from "../../modules/files/local-fallback-storage";
