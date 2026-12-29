import type { PrismaClient } from "@prisma/client";
import type { UsageLogJob } from "../queues/usage-log.queue.js";

export async function saveRequestLog(
  db: Pick<PrismaClient, "requestLog" | "apiKey">,
  job: UsageLogJob,
): Promise<void> {
  await db.requestLog.create({
    data: {
      requestId: job.requestId,
      projectId: job.projectId,
      apiKeyId: job.apiKeyId,
      requestedModel: job.requestedModel,
      servedModelId: job.servedModelId,
      statusCode: job.statusCode,
      isStream: job.isStream,
      cacheHit: job.cacheHit,
      fallbackUsed: job.fallbackUsed,
      promptTokens: job.promptTokens,
      completionTokens: job.completionTokens,
      totalTokens: job.totalTokens,
      costUsd: job.costUsd,
      usageEstimated: job.usageEstimated,
      latencyMs: job.latencyMs,
      errorCode: job.errorCode,
    },
  });

  await db.apiKey.update({
    where: { id: job.apiKeyId },
    data: { lastUsedAt: new Date() },
  });
}
