import { describe, expect, it, vi } from "vitest";
import { saveRequestLog } from "../src/repositories/request-log.repository.js";
import type { UsageLogJob } from "../src/queues/usage-log.queue.js";

describe("request-log repository", () => {
  it("persists the usage log and updates apiKey lastUsedAt", async () => {
    const create = vi.fn().mockResolvedValue({});
    const update = vi.fn().mockResolvedValue({});
    const db = {
      requestLog: { create },
      apiKey: { update },
    } as unknown as Parameters<typeof saveRequestLog>[0];

    const job: UsageLogJob = {
      requestId: "req_123",
      projectId: "proj_1",
      apiKeyId: "key_1",
      requestedModel: "llama-3.3-70b-versatile",
      servedModelId: "model_1",
      statusCode: 200,
      isStream: false,
      cacheHit: false,
      fallbackUsed: false,
      promptTokens: 100,
      completionTokens: 50,
      totalTokens: 150,
      costUsd: "0.000099",
      usageEstimated: false,
      latencyMs: 320,
      errorCode: null,
    };

    await saveRequestLog(db, job);

    expect(create).toHaveBeenCalledWith({ data: job });
    expect(update).toHaveBeenCalledWith({
      where: { id: "key_1" },
      data: { lastUsedAt: expect.any(Date) },
    });
  });
});
