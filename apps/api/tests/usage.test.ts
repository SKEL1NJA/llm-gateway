import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import type { UsageDeps } from "../src/routes/usage.js";

function createTestUsageDeps(): UsageDeps {
  return {
    getSessionUserId: async (sessionToken) =>
      sessionToken === "user_1" ? "user_1" : null,
    isProjectOwner: async (userId, projectId) =>
      userId === "user_1" && projectId === "proj_1",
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
});
