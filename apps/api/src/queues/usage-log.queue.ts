import { Queue, Worker, type ConnectionOptions } from "bullmq";

export const USAGE_LOG_QUEUE_NAME = "usage-logs";

export interface UsageLogJob {
  requestId: string;
  projectId: string;
  apiKeyId: string;
  requestedModel: string;
  servedModelId: string | null;
  statusCode: number;
  isStream: boolean;
  cacheHit: boolean;
  fallbackUsed: boolean;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  costUsd: string;
  usageEstimated: boolean;
  latencyMs: number;
  errorCode: string | null;
}

export function createUsageLogQueue(connection: ConnectionOptions) {
  return new Queue<UsageLogJob>(USAGE_LOG_QUEUE_NAME, {
    connection,
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: "exponential", delay: 1_000 },
      removeOnComplete: 1_000,
      removeOnFail: 5_000,
    },
  });
}

export function createUsageLogWorker(
  connection: ConnectionOptions,
  saveLog: (job: UsageLogJob) => Promise<void>,
) {
  return new Worker<UsageLogJob>(
    USAGE_LOG_QUEUE_NAME,
    async (job) => {
      await saveLog(job.data);
    },
    { connection, concurrency: 5 },
  );
}
