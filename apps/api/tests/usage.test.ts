import type { PrismaClient } from "@prisma/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "../src/app.js";
import { createUsageRepository } from "../src/repositories/usage.repository.js";
import type { UsageDeps } from "../src/routes/usage.js";

function createTestUsageDeps(): UsageDeps {
  return {
    getSessionUserId: async (sessionToken) =>
      sessionToken === "user_1" ? "user_1" : null,
    isProjectOwner: async (userId, projectId) =>
      userId === "user_1" && projectId === "proj_1",
    isApiKeyInProject: async (projectId, apiKeyId) =>
      projectId === "proj_1" && apiKeyId === "key_1",
    getSummary: async () => ({
      totalRequests: 42,
      totalTokens: 12_500,
      costUsd: "0.004200",
      cacheHitRate: 0.25,
      errorRate: 0.02,
      avgLatencyMs: 310,
    }),
    getLogs: async () => ({
      data: [
        {
          id: "log_1",
          requestId: "req_1",
          apiKeyId: "key_1",
          requestedModel: "meta-llama/llama-3.3-70b-instruct:free",
          statusCode: 200,
          cacheHit: true,
          fallbackUsed: false,
          totalTokens: 120,
          costUsd: "0.000000",
          latencyMs: 18,
          createdAt: new Date("2026-12-27T00:00:00.000Z"),
        },
      ],
      nextCursor: null,
    }),
    getTimeseries: async ({ interval }) => [
      {
        bucket: new Date("2026-12-26T00:00:00.000Z"),
        requests: 0,
        totalTokens: 0,
        costUsd: "0.000000",
        errors: 0,
        cacheHits: 0,
      },
      {
        bucket: new Date(interval === "day" ? "2026-12-27T00:00:00.000Z" : "2026-12-26T01:00:00.000Z"),
        requests: 3,
        totalTokens: 360,
        costUsd: "0.000120",
        errors: 1,
        cacheHits: 1,
      },
    ],
  };
}

describe("usage routes", () => {
  let app: Awaited<ReturnType<typeof buildApp>> | undefined;

  afterEach(async () => {
    if (app) {
      await app.close();
      app = undefined;
    }
  });

  it("returns 401 without session auth", async () => {
    app = await buildApp({ logLevel: "silent", usage: createTestUsageDeps() });

    const response = await app.inject({
      method: "GET",
      url: "/v1/usage/summary?projectId=proj_1",
    });

    expect(response.statusCode).toBe(401);
  });

  it("returns 403 for a project the user does not own", async () => {
    app = await buildApp({ logLevel: "silent", usage: createTestUsageDeps() });

    const response = await app.inject({
      method: "GET",
      url: "/v1/usage/summary?projectId=other_project",
      cookies: { lgw_session: "user_1" },
    });

    expect(response.statusCode).toBe(403);
  });

  it("returns usage summary and paginated logs for owned projects", async () => {
    app = await buildApp({ logLevel: "silent", usage: createTestUsageDeps() });
    const cookies = { lgw_session: "user_1" };

    const summary = await app.inject({
      method: "GET",
      url: "/v1/usage/summary?projectId=proj_1",
      cookies,
    });
    expect(summary.statusCode).toBe(200);
    expect(summary.json().data.totalRequests).toBe(42);

    const logs = await app.inject({
      method: "GET",
      url: "/v1/usage/logs?projectId=proj_1&limit=10&apiKeyId=key_1&from=2026-12-20T00:00:00.000Z&to=2026-12-28T00:00:00.000Z",
      cookies,
    });
    expect(logs.statusCode).toBe(200);
    expect(logs.json().data).toHaveLength(1);
    expect(logs.json().nextCursor).toBeNull();
  });

  it("returns zero-filled timeseries buckets for the requested interval", async () => {
    app = await buildApp({ logLevel: "silent", usage: createTestUsageDeps() });

    const response = await app.inject({
      method: "GET",
      url: "/v1/usage/timeseries?projectId=proj_1&interval=hour&from=2026-12-26T00:00:00.000Z&to=2026-12-26T02:00:00.000Z",
      cookies: { lgw_session: "user_1" },
    });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.meta.interval).toBe("hour");
    expect(body.data).toHaveLength(2);
    expect(body.data[0]).toEqual({
      bucket: "2026-12-26T00:00:00.000Z",
      requests: 0,
      totalTokens: 0,
      costUsd: "0.000000",
      errors: 0,
      cacheHits: 0,
    });
  });

  it("defaults timeseries to daily buckets", async () => {
    app = await buildApp({ logLevel: "silent", usage: createTestUsageDeps() });

    const response = await app.inject({
      method: "GET",
      url: "/v1/usage/timeseries?projectId=proj_1",
      cookies: { lgw_session: "user_1" },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().meta.interval).toBe("day");
  });

  it.each([
    ["an unknown interval", "interval=week"],
    ["from after to", "from=2026-12-27T00:00:00.000Z&to=2026-12-26T00:00:00.000Z"],
    ["too many hourly buckets", "interval=hour&from=2026-01-01T00:00:00.000Z&to=2026-12-01T00:00:00.000Z"],
  ])("rejects %s with VALIDATION_ERROR", async (_label, params) => {
    app = await buildApp({ logLevel: "silent", usage: createTestUsageDeps() });

    const response = await app.inject({
      method: "GET",
      url: `/v1/usage/timeseries?projectId=proj_1&${params}`,
      cookies: { lgw_session: "user_1" },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe("VALIDATION_ERROR");
  });

  it("enforces project ownership on timeseries", async () => {
    app = await buildApp({ logLevel: "silent", usage: createTestUsageDeps() });

    const response = await app.inject({
      method: "GET",
      url: "/v1/usage/timeseries?projectId=other_project",
      cookies: { lgw_session: "user_1" },
    });

    expect(response.statusCode).toBe(403);
  });

  it.each([
    "/v1/usage/summary?projectId=proj_1&apiKeyId=foreign_key",
    "/v1/usage/timeseries?projectId=proj_1&apiKeyId=foreign_key",
    "/v1/usage/logs?projectId=proj_1&apiKeyId=foreign_key",
  ])("rejects apiKeyId outside the project with 400 VALIDATION_ERROR on %s", async (url) => {
    app = await buildApp({ logLevel: "silent", usage: createTestUsageDeps() });

    const response = await app.inject({
      method: "GET",
      url,
      cookies: { lgw_session: "user_1" },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe("VALIDATION_ERROR");
  });
});

describe("usage repository error-rate & estimated usage handling", () => {
  it("excludes 499 client disconnects from summary error count", async () => {
    const aggregate = vi.fn().mockResolvedValue({
      _count: { _all: 10 },
      _sum: { totalTokens: 500, costUsd: "0.001000" },
      _avg: { latencyMs: 120 },
    });
    const count = vi.fn().mockResolvedValueOnce(2).mockResolvedValueOnce(1);

    const repo = createUsageRepository({
      requestLog: { aggregate, count },
    } as unknown as PrismaClient);

    const summary = await repo.getSummary({
      projectId: "proj_1",
      from: new Date("2026-12-20T00:00:00.000Z"),
      to: new Date("2026-12-27T00:00:00.000Z"),
    });

    expect(summary.errorRate).toBe(0.1);
    expect(count).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: expect.objectContaining({
          statusCode: { gte: 400, not: 499 },
        }),
      }),
    );
  });

  it("excludes 499 from timeseries SQL error filter and returns usageEstimated on logs", async () => {
    const queryRaw = vi.fn().mockResolvedValue([]);
    const findMany = vi.fn().mockResolvedValue([
      {
        id: "log_1",
        requestId: "req_1",
        apiKeyId: "key_1",
        requestedModel: "llama-3.3-70b-versatile",
        servedModel: { slug: "llama-3.3-70b-versatile" },
        statusCode: 499,
        isStream: true,
        cacheHit: false,
        fallbackUsed: false,
        totalTokens: 45,
        costUsd: "0.000030",
        usageEstimated: true,
        latencyMs: 210,
        errorCode: "CLIENT_DISCONNECTED",
        createdAt: new Date("2026-12-27T00:00:00.000Z"),
      },
    ]);

    const repo = createUsageRepository({
      $queryRaw: queryRaw,
      requestLog: { findMany },
    } as unknown as PrismaClient);

    await repo.getTimeseries({
      projectId: "proj_1",
      from: new Date("2026-12-26T00:00:00.000Z"),
      to: new Date("2026-12-27T00:00:00.000Z"),
      interval: "day",
    });

    const sqlStrings = (queryRaw.mock.calls[0]![0] as TemplateStringsArray).join(" ");
    expect(sqlStrings).toContain("499");

    const logs = await repo.getLogs({
      projectId: "proj_1",
      from: new Date("2026-12-26T00:00:00.000Z"),
      to: new Date("2026-12-27T00:00:00.000Z"),
      limit: 10,
    });

    expect(logs.data[0]?.usageEstimated).toBe(true);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({
          usageEstimated: true,
        }),
      }),
    );
  });
});
