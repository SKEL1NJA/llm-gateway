import http from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "../src/app.js";
import { hashApiKey } from "../src/lib/api-key.js";
import type { ChatCompletionResponse, LlmProvider } from "../src/providers/types.js";
import type { GatewayDeps, GatewayModel } from "../src/routes/gateway.js";

const RAW_KEY = "lgw_live_test_key_123";
const OTHER_PROJECT_RAW_KEY = "lgw_live_other_proj_456";
const BUDGET_CAPPED_RAW_KEY = "lgw_live_budget_key_789";
const TEST_MODEL: GatewayModel = {
  id: "model_1",
  slug: "meta-llama/llama-3.3-70b-instruct:free",
  provider: "openrouter",
  inputCostPer1m: "0.000000",
  outputCostPer1m: "0.000000",
};

const sampleCompletion: ChatCompletionResponse = {
  id: "chatcmpl_1",
  object: "chat.completion",
  created: 1_766_650_000,
  model: TEST_MODEL.slug,
  choices: [
    {
      index: 0,
      message: { role: "assistant", content: "Hello from gateway!" },
      finish_reason: "stop",
    },
  ],
  usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
};

const PRICED_STREAM_MODEL: GatewayModel = {
  id: "model_priced",
  slug: "llama-3.3-70b-versatile",
  provider: "openrouter",
  inputCostPer1m: "1.000000",
  outputCostPer1m: "2.000000",
};

function encodeSse(lines: string[]): Uint8Array {
  return new TextEncoder().encode(lines.join(""));
}

function createTestDeps(rateLimitRpm = 60): {
  deps: GatewayDeps;
  enqueueUsageLog: ReturnType<typeof vi.fn>;
  saveUsageLogFallback: ReturnType<typeof vi.fn>;
  getApiKeyMonthlySpendUsd: ReturnType<typeof vi.fn>;
  chatCompletion: ReturnType<typeof vi.fn>;
  chatCompletionStream: ReturnType<typeof vi.fn>;
} {
  const counts = new Map<string, number>();
  const cache = new Map<string, string>();
  const enqueueUsageLog = vi.fn().mockResolvedValue(undefined);
  const saveUsageLogFallback = vi.fn().mockResolvedValue(undefined);
  const getApiKeyMonthlySpendUsd = vi.fn().mockResolvedValue("0.000000");
  const chatCompletion = vi.fn().mockResolvedValue(sampleCompletion);
  const chatCompletionStream = vi.fn();
  const provider: LlmProvider = {
    name: "openrouter",
    chatCompletion,
    chatCompletionStream,
  };

  return {
    enqueueUsageLog,
    saveUsageLogFallback,
    getApiKeyMonthlySpendUsd,
    chatCompletion,
    chatCompletionStream,
    deps: {
      findApiKeyByHash: async (keyHash) => {
        if (keyHash === hashApiKey(RAW_KEY)) {
          return {
            id: "key_1",
            projectId: "proj_1",
            rateLimitRpm,
            monthlyBudgetUsd: null,
            revokedAt: null,
          };
        }
        if (keyHash === hashApiKey(OTHER_PROJECT_RAW_KEY)) {
          return {
            id: "key_2",
            projectId: "proj_2",
            rateLimitRpm,
            monthlyBudgetUsd: null,
            revokedAt: null,
          };
        }
        if (keyHash === hashApiKey(BUDGET_CAPPED_RAW_KEY)) {
          return {
            id: "key_budget",
            projectId: "proj_1",
            rateLimitRpm,
            monthlyBudgetUsd: "10.000000",
            revokedAt: null,
          };
        }
        return null;
      },
      listEnabledModels: async () => [TEST_MODEL],
      resolveRoutingTargets: async () => [TEST_MODEL],
      providers: new Map([["openrouter", provider]]),
      rateLimitStore: {
        async increment(key) {
          const next = (counts.get(key) ?? 0) + 1;
          counts.set(key, next);
          return next;
        },
      },
      cacheStore: {
        async get(key) {
          return cache.get(key) ?? null;
        },
        async set(key, value) {
          cache.set(key, value);
        },
      },
      enqueueUsageLog,
      saveUsageLogFallback,
      getApiKeyMonthlySpendUsd,
    },
  };
}

describe("gateway routes", () => {
  let app: Awaited<ReturnType<typeof buildApp>> | undefined;

  afterEach(async () => {
    if (app) {
      await app.close();
      app = undefined;
    }
  });

  it("rejects requests without a valid API key", async () => {
    const { deps } = createTestDeps();
    app = await buildApp({ logLevel: "silent", gateway: deps });

    const response = await app.inject({ method: "GET", url: "/v1/models" });

    expect(response.statusCode).toBe(401);
    expect(response.json().error.code).toBe("UNAUTHORIZED");
  });

  it("rejects API keys belonging to an archived project", async () => {
    const { deps } = createTestDeps();
    deps.findApiKeyByHash = async () => ({
      id: "key_archived",
      projectId: "proj_archived",
      rateLimitRpm: 60,
      revokedAt: null,
      projectArchivedAt: new Date(),
    });
    app = await buildApp({ logLevel: "silent", gateway: deps });

    const response = await app.inject({
      method: "GET",
      url: "/v1/models",
      headers: { authorization: `Bearer ${RAW_KEY}` },
    });

    expect(response.statusCode).toBe(401);
    expect(response.json().error.code).toBe("UNAUTHORIZED");
  });

  it("lists enabled models with a valid API key", async () => {
    const { deps } = createTestDeps();
    app = await buildApp({ logLevel: "silent", gateway: deps });

    const response = await app.inject({
      method: "GET",
      url: "/v1/models",
      headers: { authorization: `Bearer ${RAW_KEY}` },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().data).toEqual([
      {
        id: TEST_MODEL.slug,
        provider: "openrouter",
        inputCostPer1m: "0.000000",
        outputCostPer1m: "0.000000",
      },
    ]);
  });

  it("handles cache MISS then HIT and enqueues usage logs", async () => {
    const { deps, enqueueUsageLog, chatCompletion } = createTestDeps();
    app = await buildApp({ logLevel: "silent", gateway: deps });

    const payload = {
      model: TEST_MODEL.slug,
      messages: [{ role: "user", content: "Hi" }],
    };

    const first = await app.inject({
      method: "POST",
      url: "/v1/chat/completions",
      headers: { authorization: `Bearer ${RAW_KEY}` },
      payload,
    });

    expect(first.statusCode).toBe(200);
    expect(first.headers["x-cache"]).toBe("MISS");
    expect(first.headers["x-served-model"]).toBe(TEST_MODEL.slug);
    expect(chatCompletion).toHaveBeenCalledTimes(1);

    const second = await app.inject({
      method: "POST",
      url: "/v1/chat/completions",
      headers: { authorization: `Bearer ${RAW_KEY}` },
      payload,
    });

    expect(second.statusCode).toBe(200);
    expect(second.headers["x-cache"]).toBe("HIT");
    expect(chatCompletion).toHaveBeenCalledTimes(1);
    expect(enqueueUsageLog).toHaveBeenCalledTimes(2);
  });

  it("does not share cached responses across different projects", async () => {
    const { deps, chatCompletion } = createTestDeps();
    app = await buildApp({ logLevel: "silent", gateway: deps });

    const payload = {
      model: TEST_MODEL.slug,
      messages: [{ role: "user", content: "Shared prompt?" }],
    };

    const first = await app.inject({
      method: "POST",
      url: "/v1/chat/completions",
      headers: { authorization: `Bearer ${RAW_KEY}` },
      payload,
    });
    expect(first.statusCode).toBe(200);
    expect(first.headers["x-cache"]).toBe("MISS");

    const secondOtherProject = await app.inject({
      method: "POST",
      url: "/v1/chat/completions",
      headers: { authorization: `Bearer ${OTHER_PROJECT_RAW_KEY}` },
      payload,
    });
    expect(secondOtherProject.statusCode).toBe(200);
    expect(secondOtherProject.headers["x-cache"]).toBe("MISS");
    expect(chatCompletion).toHaveBeenCalledTimes(2);
  });

  it("returns 429 when rate limit is exceeded", async () => {
    const { deps } = createTestDeps(1);
    app = await buildApp({ logLevel: "silent", gateway: deps });

    const payload = {
      model: TEST_MODEL.slug,
      messages: [{ role: "user", content: "Hi" }],
    };

    await app.inject({
      method: "POST",
      url: "/v1/chat/completions",
      headers: { authorization: `Bearer ${RAW_KEY}` },
      payload,
    });

    const blocked = await app.inject({
      method: "POST",
      url: "/v1/chat/completions",
      headers: { authorization: `Bearer ${RAW_KEY}` },
      payload,
    });

    expect(blocked.statusCode).toBe(429);
    expect(blocked.json().error.code).toBe("RATE_LIMIT_EXCEEDED");
    expect(blocked.headers["x-ratelimit-remaining"]).toBe("0");
  });

  it("streams SSE chunks, parses final usage chunk for real tokens/cost, and logs once", async () => {
    const { deps, enqueueUsageLog, chatCompletionStream } = createTestDeps();
    deps.resolveRoutingTargets = async () => [PRICED_STREAM_MODEL];

    chatCompletionStream.mockResolvedValue(
      new ReadableStream<Uint8Array>({
        start(controller) {
          // Split across chunk boundary to verify streaming SSE line buffering
          controller.enqueue(
            encodeSse([
              'data: {"id":"chatcmpl_s1","choices":[{"index":0,"delta":{"content":"Hello "}}]}\n\n',
              'data: {"id":"chatcmpl_s1","choices":[{"index":0,"del',
            ]),
          );
          controller.enqueue(
            encodeSse([
              'ta":{"content":"world"}}]}\n\n',
              'data: {"id":"chatcmpl_s1","choices":[],"usage":{"prompt_tokens":20,"completion_tokens":10,"total_tokens":30}}\n\n',
              "data: [DONE]\n\n",
            ]),
          );
          controller.close();
        },
      }),
    );

    app = await buildApp({ logLevel: "silent", gateway: deps });

    const response = await app.inject({
      method: "POST",
      url: "/v1/chat/completions",
      headers: { authorization: `Bearer ${RAW_KEY}` },
      payload: {
        model: PRICED_STREAM_MODEL.slug,
        messages: [{ role: "user", content: "Say hello world" }],
        stream: true,
      },
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("text/event-stream");
    expect(response.body).toContain("data: [DONE]");
    expect(enqueueUsageLog).toHaveBeenCalledTimes(1);
    expect(enqueueUsageLog).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 200,
        isStream: true,
        promptTokens: 20,
        completionTokens: 10,
        totalTokens: 30,
        costUsd: "0.000040",
        usageEstimated: false,
        errorCode: null,
      }),
    );
  });

  it("logs 502 UPSTREAM_STREAM_ERROR with estimated usage once when provider fails mid-stream", async () => {
    const { deps, enqueueUsageLog, chatCompletionStream } = createTestDeps();
    deps.resolveRoutingTargets = async () => [PRICED_STREAM_MODEL];

    let readCount = 0;
    chatCompletionStream.mockResolvedValue(
      new ReadableStream<Uint8Array>({
        pull(controller) {
          readCount += 1;
          if (readCount === 1) {
            controller.enqueue(
              encodeSse([
                'data: {"id":"chatcmpl_s2","choices":[{"index":0,"delta":{"content":"Partial answer before crash"}}]}\n\n',
              ]),
            );
            return;
          }
          controller.error(new Error("Upstream connection reset"));
        },
      }),
    );

    app = await buildApp({ logLevel: "silent", gateway: deps });
    const baseUrl = await app.listen({ port: 0, host: "127.0.0.1" });

    const received = await new Promise<string>((resolve) => {
      const chunks: Buffer[] = [];
      const req = http.request(
        `${baseUrl}/v1/chat/completions`,
        {
          method: "POST",
          headers: {
            authorization: `Bearer ${RAW_KEY}`,
            "content-type": "application/json",
          },
        },
        (res) => {
          res.on("data", (chunk: Buffer) => chunks.push(chunk));
          res.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
          res.on("close", () => resolve(Buffer.concat(chunks).toString("utf8")));
          res.on("error", () => resolve(Buffer.concat(chunks).toString("utf8")));
        },
      );
      req.on("error", () => resolve(Buffer.concat(chunks).toString("utf8")));
      req.write(
        JSON.stringify({
          model: PRICED_STREAM_MODEL.slug,
          messages: [{ role: "user", content: "Explain backpressure in detail" }],
          stream: true,
        }),
      );
      req.end();
    });

    await vi.waitFor(() => {
      expect(enqueueUsageLog).toHaveBeenCalledTimes(1);
    });

    expect(received).toContain("Partial answer before crash");
    const loggedJob = enqueueUsageLog.mock.calls[0]![0];
    expect(loggedJob).toMatchObject({
      statusCode: 502,
      isStream: true,
      errorCode: "UPSTREAM_STREAM_ERROR",
      usageEstimated: true,
    });
    expect(loggedJob.promptTokens).toBeGreaterThan(0);
    expect(loggedJob.completionTokens).toBeGreaterThan(0);
    expect(loggedJob.totalTokens).toBe(
      loggedJob.promptTokens + loggedJob.completionTokens,
    );
    expect(Number(loggedJob.costUsd)).toBeGreaterThan(0);
  });

  it("cancels upstream work and logs 499 CLIENT_DISCONNECTED with estimated usage once when client disconnects", async () => {
    const { deps, enqueueUsageLog, chatCompletionStream } = createTestDeps();
    deps.resolveRoutingTargets = async () => [PRICED_STREAM_MODEL];

    let upstreamSignal: AbortSignal | undefined;
    let streamCancelled = false;

    chatCompletionStream.mockImplementation(async (_req, signal?: AbortSignal) => {
      upstreamSignal = signal;
      return new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(
            encodeSse([
              'data: {"id":"chatcmpl_s3","choices":[{"index":0,"delta":{"content":"First chunk before hangup"}}]}\n\n',
            ]),
          );
        },
        cancel() {
          streamCancelled = true;
        },
      });
    });

    app = await buildApp({ logLevel: "silent", gateway: deps });
    const baseUrl = await app.listen({ port: 0, host: "127.0.0.1" });

    await new Promise<void>((resolve, reject) => {
      const req = http.request(
        `${baseUrl}/v1/chat/completions`,
        {
          method: "POST",
          headers: {
            authorization: `Bearer ${RAW_KEY}`,
            "content-type": "application/json",
          },
        },
        (res) => {
          res.once("data", () => {
            req.destroy();
            resolve();
          });
        },
      );
      req.on("error", (err: NodeJS.ErrnoException) => {
        if (err.code === "ECONNRESET") {
          resolve();
          return;
        }
        reject(err);
      });
      req.write(
        JSON.stringify({
          model: PRICED_STREAM_MODEL.slug,
          messages: [{ role: "user", content: "Write a very long story" }],
          stream: true,
        }),
      );
      req.end();
    });

    await vi.waitFor(() => {
      expect(enqueueUsageLog).toHaveBeenCalledTimes(1);
    });

    expect(upstreamSignal?.aborted).toBe(true);
    expect(streamCancelled).toBe(true);

    const loggedJob = enqueueUsageLog.mock.calls[0]![0];
    expect(loggedJob).toMatchObject({
      statusCode: 499,
      isStream: true,
      errorCode: "CLIENT_DISCONNECTED",
      usageEstimated: true,
    });
    expect(loggedJob.promptTokens).toBeGreaterThan(0);
    expect(loggedJob.completionTokens).toBeGreaterThan(0);
    expect(Number(loggedJob.costUsd)).toBeGreaterThan(0);
  });

  it("handles queue rejections without unhandled rejections and falls back to direct DB persistence across normal, cached, and streamed completions", async () => {
    const {
      deps,
      enqueueUsageLog,
      saveUsageLogFallback,
      chatCompletionStream,
    } = createTestDeps();

    enqueueUsageLog.mockRejectedValue(new Error("Redis ECONNREFUSED"));
    chatCompletionStream.mockResolvedValue(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(
            encodeSse([
              'data: {"id":"chatcmpl_fb","choices":[{"index":0,"delta":{"content":"Hi"}}]}\n\n',
              'data: {"id":"chatcmpl_fb","choices":[],"usage":{"prompt_tokens":8,"completion_tokens":2,"total_tokens":10}}\n\n',
              "data: [DONE]\n\n",
            ]),
          );
          controller.close();
        },
      }),
    );

    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);

    try {
      app = await buildApp({ logLevel: "silent", gateway: deps });

      const payload = {
        model: TEST_MODEL.slug,
        messages: [{ role: "user", content: "Fallback log test" }],
      };

      // 1. Normal completion (cache MISS)
      const missRes = await app.inject({
        method: "POST",
        url: "/v1/chat/completions",
        headers: { authorization: `Bearer ${RAW_KEY}` },
        payload,
      });
      expect(missRes.statusCode).toBe(200);
      expect(missRes.headers["x-cache"]).toBe("MISS");

      // 2. Cache HIT
      const hitRes = await app.inject({
        method: "POST",
        url: "/v1/chat/completions",
        headers: { authorization: `Bearer ${RAW_KEY}` },
        payload,
      });
      expect(hitRes.statusCode).toBe(200);
      expect(hitRes.headers["x-cache"]).toBe("HIT");

      // 3. Stream completion
      const streamRes = await app.inject({
        method: "POST",
        url: "/v1/chat/completions",
        headers: { authorization: `Bearer ${RAW_KEY}` },
        payload: { ...payload, stream: true },
      });
      expect(streamRes.statusCode).toBe(200);

      // 4. Even if direct fallback ALSO rejects, no unhandled rejection escapes
      saveUsageLogFallback.mockRejectedValueOnce(new Error("Postgres down too"));
      const bothDownRes = await app.inject({
        method: "POST",
        url: "/v1/chat/completions",
        headers: { authorization: `Bearer ${RAW_KEY}` },
        payload,
      });
      expect(bothDownRes.statusCode).toBe(200);

      await vi.waitFor(() => {
        expect(saveUsageLogFallback).toHaveBeenCalledTimes(4);
      });
      await new Promise((r) => setTimeout(r, 20));

      expect(unhandled).toHaveLength(0);
      expect(saveUsageLogFallback).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ cacheHit: false, isStream: false }),
      );
      expect(saveUsageLogFallback).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ cacheHit: true, isStream: false }),
      );
      expect(saveUsageLogFallback).toHaveBeenNthCalledWith(
        3,
        expect.objectContaining({ cacheHit: false, isStream: true, totalTokens: 10 }),
      );
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("enforces monthlyBudgetUsd with 429 BUDGET_EXCEEDED before cache lookup and skips spend query for uncapped keys", async () => {
    const { deps, getApiKeyMonthlySpendUsd, chatCompletion } = createTestDeps();
    app = await buildApp({ logLevel: "silent", gateway: deps });

    const payload = {
      model: TEST_MODEL.slug,
      messages: [{ role: "user", content: "Budget check prompt" }],
    };

    // Uncapped key in proj_1 warms cache and should NOT query monthly spend
    const uncappedRes = await app.inject({
      method: "POST",
      url: "/v1/chat/completions",
      headers: { authorization: `Bearer ${RAW_KEY}` },
      payload,
    });
    expect(uncappedRes.statusCode).toBe(200);
    expect(getApiKeyMonthlySpendUsd).not.toHaveBeenCalled();

    // Capped key below budget ($9.999999 < $10.000000) succeeds
    getApiKeyMonthlySpendUsd.mockResolvedValueOnce("9.999999");
    const underBudgetRes = await app.inject({
      method: "POST",
      url: "/v1/chat/completions",
      headers: { authorization: `Bearer ${BUDGET_CAPPED_RAW_KEY}` },
      payload,
    });
    expect(underBudgetRes.statusCode).toBe(200);
    expect(getApiKeyMonthlySpendUsd).toHaveBeenCalledTimes(1);
    const [checkedKeyId, monthStart] = getApiKeyMonthlySpendUsd.mock.calls[0] as [
      string,
      Date,
    ];
    expect(checkedKeyId).toBe("key_budget");
    expect(monthStart.getUTCDate()).toBe(1);
    expect(monthStart.getUTCHours()).toBe(0);

    // Capped key at/over budget ($10.000000 >= $10.000000) is blocked with 429 BUDGET_EXCEEDED even on a cached prompt
    getApiKeyMonthlySpendUsd.mockResolvedValueOnce("10.000000");
    const overBudgetRes = await app.inject({
      method: "POST",
      url: "/v1/chat/completions",
      headers: { authorization: `Bearer ${BUDGET_CAPPED_RAW_KEY}` },
      payload,
    });
    expect(overBudgetRes.statusCode).toBe(429);
    expect(overBudgetRes.json().error.code).toBe("BUDGET_EXCEEDED");
    expect(chatCompletion).toHaveBeenCalledTimes(1);
  });

  it("logs a 502 UPSTREAM_PROVIDER_ERROR usage record when all providers fail before streaming starts", async () => {
    const { deps, enqueueUsageLog, chatCompletionStream } = createTestDeps();
    chatCompletionStream.mockRejectedValue(new Error("Upstream 503 before stream"));
    app = await buildApp({ logLevel: "silent", gateway: deps });

    const response = await app.inject({
      method: "POST",
      url: "/v1/chat/completions",
      headers: { authorization: `Bearer ${RAW_KEY}` },
      payload: {
        model: TEST_MODEL.slug,
        messages: [{ role: "user", content: "Stream that fails before headers" }],
        stream: true,
      },
    });

    expect(response.statusCode).toBe(502);
    expect(response.json().error.code).toBe("UPSTREAM_PROVIDER_ERROR");
    await vi.waitFor(() => {
      expect(enqueueUsageLog).toHaveBeenCalledTimes(1);
    });
    expect(enqueueUsageLog).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: "proj_1",
        apiKeyId: "key_1",
        requestedModel: TEST_MODEL.slug,
        servedModelId: null,
        statusCode: 502,
        isStream: true,
        cacheHit: false,
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        costUsd: "0.000000",
        usageEstimated: false,
        errorCode: "UPSTREAM_PROVIDER_ERROR",
      }),
    );
  });

  it("logs server warnings for rate-limited and over-budget requests without enqueueing request_logs", async () => {
    const { deps, enqueueUsageLog, getApiKeyMonthlySpendUsd } = createTestDeps(1);
    app = await buildApp({ logLevel: "silent", gateway: deps });
    const warnSpy = vi.spyOn(app.log, "warn");

    const payload = {
      model: TEST_MODEL.slug,
      messages: [{ role: "user", content: "Hello" }],
    };

    // First request succeeds
    const first = await app.inject({
      method: "POST",
      url: "/v1/chat/completions",
      headers: { authorization: `Bearer ${RAW_KEY}` },
      payload,
    });
    expect(first.statusCode).toBe(200);
    await vi.waitFor(() => {
      expect(enqueueUsageLog).toHaveBeenCalledTimes(1);
    });

    // Second request is rate-limited: server warning only, no extra usage log
    const rateLimited = await app.inject({
      method: "POST",
      url: "/v1/chat/completions",
      headers: { authorization: `Bearer ${RAW_KEY}` },
      payload,
    });
    expect(rateLimited.statusCode).toBe(429);
    expect(rateLimited.json().error.code).toBe("RATE_LIMIT_EXCEEDED");

    // Over-budget request: server warning only, no extra usage log
    getApiKeyMonthlySpendUsd.mockResolvedValueOnce("10.000000");
    const overBudget = await app.inject({
      method: "POST",
      url: "/v1/chat/completions",
      headers: { authorization: `Bearer ${BUDGET_CAPPED_RAW_KEY}` },
      payload,
    });
    expect(overBudget.statusCode).toBe(429);
    expect(overBudget.json().error.code).toBe("BUDGET_EXCEEDED");

    await new Promise((r) => setTimeout(r, 20));
    expect(enqueueUsageLog).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith(
      expect.objectContaining({ apiKeyId: "key_1", projectId: "proj_1" }),
      "rate limit exceeded",
    );
    expect(warnSpy).toHaveBeenCalledWith(
      expect.objectContaining({ apiKeyId: "key_budget", projectId: "proj_1" }),
      "monthly budget exceeded",
    );
  });

  it("estimates usage and sets usageEstimated true when a completed stream omits usage", async () => {
    const { deps, enqueueUsageLog, chatCompletionStream } = createTestDeps();
    deps.resolveRoutingTargets = async () => [PRICED_STREAM_MODEL];
    chatCompletionStream.mockResolvedValue(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(
            encodeSse([
              'data: {"id":"chatcmpl_no_usage","choices":[{"index":0,"delta":{"content":"Estimated stream reply"}}]}\n\n',
              "data: [DONE]\n\n",
            ]),
          );
          controller.close();
        },
      }),
    );

    app = await buildApp({ logLevel: "silent", gateway: deps });

    const response = await app.inject({
      method: "POST",
      url: "/v1/chat/completions",
      headers: { authorization: `Bearer ${RAW_KEY}` },
      payload: {
        model: PRICED_STREAM_MODEL.slug,
        messages: [{ role: "user", content: "No usage chunk provider" }],
        stream: true,
      },
    });

    expect(response.statusCode).toBe(200);
    await vi.waitFor(() => {
      expect(enqueueUsageLog).toHaveBeenCalledTimes(1);
    });
    const loggedJob = enqueueUsageLog.mock.calls[0]![0];
    expect(loggedJob).toMatchObject({
      statusCode: 200,
      isStream: true,
      usageEstimated: true,
      errorCode: null,
    });
    expect(loggedJob.promptTokens).toBeGreaterThan(0);
    expect(loggedJob.completionTokens).toBeGreaterThan(0);
    expect(loggedJob.totalTokens).toBe(
      loggedJob.promptTokens + loggedJob.completionTokens,
    );
    expect(Number(loggedJob.costUsd)).toBeGreaterThan(0);
  });
});
