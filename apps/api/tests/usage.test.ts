import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import type { UsageDeps } from "../src/routes/usage.js";

function createTestUsageDeps(): UsageDeps {
  return {
    getSessionUserId: async (authHeader) =>
      authHeader === "Bearer user_1" ? "user_1" : null,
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
      headers: { authorization: "Bearer user_1" },
    });

    expect(response.statusCode).toBe(403);
  });

  it("returns usage summary and paginated logs for owned projects", async () => {
    app = await buildApp({ logLevel: "silent", usage: createTestUsageDeps() });
    const headers = { authorization: "Bearer user_1" };

    const summary = await app.inject({
      method: "GET",
      url: "/v1/usage/summary?projectId=proj_1",
      headers,
    });
    expect(summary.statusCode).toBe(200);
    expect(summary.json().data.totalRequests).toBe(42);

    const logs = await app.inject({
      method: "GET",
      url: "/v1/usage/logs?projectId=proj_1&limit=10",
      headers,
    });
    expect(logs.statusCode).toBe(200);
    expect(logs.json().data).toHaveLength(1);
    expect(logs.json().nextCursor).toBeNull();
  });
});
