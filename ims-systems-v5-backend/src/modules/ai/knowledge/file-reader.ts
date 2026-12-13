import type { ObjectStoragePort } from "../../files/ports";
import { createDocumentFilesAdapter } from "../../document-management";
import type { KnowledgeFileReader } from "./types";

type StorageConfig = {
  NODE_ENV?: string;
  AWS_BUCKET_SUFFIX?: string;
  AWS_PRIVATE_BUCKET?: string;
  FILES_PROVIDER?: string;
};

/**
 * Reads stored files for indexing. Attachments without their own bucket use
 * the organisation's bucket, resolved the same way as uploads.
 */
export function createKnowledgeFileReader(
  storage: ObjectStoragePort,
  config: StorageConfig | null | undefined
): KnowledgeFileReader {
  const reader = createDocumentFilesAdapter(storage);
  const resolveBucket = (organizationId: string) => {
    if (config?.NODE_ENV === "production" && config.AWS_BUCKET_SUFFIX) {
      return `${organizationId}${config.AWS_BUCKET_SUFFIX}`;
    }
    if (config?.AWS_PRIVATE_BUCKET?.trim()) return config.AWS_PRIVATE_BUCKET.trim();
    if (config?.AWS_BUCKET_SUFFIX) return `${organizationId}${config.AWS_BUCKET_SUFFIX}`;
    if (config?.FILES_PROVIDER === "memory") return `ims-v5-memory-${organizationId}`;
    return `ims-v5-${organizationId}`;
  };
  return {
    read: ({ organizationId, bucket, key, fileName }) =>
      reader.readStoredFile({
        Name: fileName,
        Key: key,
        key,
        Bucket: bucket || resolveBucket(organizationId),
      }),
  };
}
