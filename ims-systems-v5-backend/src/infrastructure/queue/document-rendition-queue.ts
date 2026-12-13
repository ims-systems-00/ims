/**
 * BullMQ queue for PDF copies of Office documents (Document Management).
 * Same Redis as the email queue. Without a queue the service converts
 * inline with in-process retries.
 */

import { Queue, Worker } from "bullmq";
import type { AppConfig } from "../../config";
import type { Logger } from "../logging/logger";
import { QUEUE_NAMES } from "./names";
import { createRedisClient } from "./redis-connection";

export type DocumentRenditionQueueJob = {
  organizationId: string;
  nodeId: string;
  sourceFileKey: string;
};

const ATTEMPTS = 4;

export function createDocumentRenditionQueue(deps: {
  config: AppConfig;
  logger: Logger;
  /** Throw to retry; `finalAttempt` tells the handler to record failure. */
  handler: (
    job: DocumentRenditionQueueJob,
    options: { finalAttempt: boolean }
  ) => Promise<void>;
}) {
  const { config, logger, handler } = deps;
  const connection = createRedisClient({
    redisUrl: config.REDIS_URL,
    logger,
    connectionName: "ims-v5-document-rendition-queue",
  });
  const queue = new Queue<DocumentRenditionQueueJob>(
    QUEUE_NAMES.documentRendition,
    {
      connection,
      defaultJobOptions: {
        attempts: ATTEMPTS,
        backoff: { type: "exponential", delay: 5000 },
        removeOnComplete: 500,
        removeOnFail: 1000,
      },
    }
  );

  let worker: Worker<DocumentRenditionQueueJob> | null = null;

  return {
    async schedule(job: DocumentRenditionQueueJob): Promise<void> {
      // One job per source file: re-queueing the same file is a no-op
      // while it is waiting or running.
      await queue.add("pdf-copy", job, {
        jobId: `rendition-${job.nodeId}-${job.sourceFileKey}`.replace(/:/g, "_"),
      });
    },
    startWorker(): void {
      if (worker) return;
      worker = new Worker<DocumentRenditionQueueJob>(
        QUEUE_NAMES.documentRendition,
        async (job) =>
          handler(job.data, {
            finalAttempt: job.attemptsMade + 1 >= (job.opts.attempts ?? ATTEMPTS),
          }),
        {
          connection: createRedisClient({
            redisUrl: config.REDIS_URL,
            logger,
            connectionName: "ims-v5-document-rendition-worker",
          }),
          // Document Server does the heavy lifting; keep it unhurried.
          concurrency: 2,
        }
      );
      worker.on("failed", (job, err) => {
        logger.warn(
          { jobId: job?.id, attemptsMade: job?.attemptsMade, err: err.message },
          "Document PDF copy attempt failed"
        );
      });
    },
    async close(): Promise<void> {
      await worker?.close();
      await queue.close();
      connection.disconnect();
    },
  };
}

export type DocumentRenditionQueue = ReturnType<
  typeof createDocumentRenditionQueue
>;
