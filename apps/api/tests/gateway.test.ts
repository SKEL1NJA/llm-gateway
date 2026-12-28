import { afterEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "../src/app.js";
import { hashApiKey } from "../src/lib/api-key.js";
import type { ChatCompletionResponse, LlmProvider } from "../src/providers/types.js";
import type { GatewayDeps, GatewayModel } from "../src/routes/gateway.js";

const RAW_KEY = "lgw_live_test_key_123";
const OTHER_PROJECT_RAW_KEY = "lgw_live_other_proj_456";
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

function createTestDeps(rateLimitRpm = 60): {
  deps: GatewayDeps;
  enqueueUsageLog: ReturnType<typeof vi.fn>;
  chatCompletion: ReturnType<typeof vi.fn>;
} {
  const counts = new Map<string, number>();
  const cache = new Map<string, string>();
  const enqueueUsageLog = vi.fn().mockResolvedValue(undefined);
  const chatCompletion = vi.fn().mockResolvedValue(sampleCompletion);
  const provider: LlmProvider = {
    name: "openrouter",
    chatCompletion,
  };

  return {
    enqueueUsageLog,
    chatCompletion,
    deps: {
      findApiKeyByHash: async (keyHash) => {
        if (keyHash === hashApiKey(RAW_KEY)) {
          return { id: "key_1", projectId: "proj_1", rateLimitRpm, revokedAt: null };
        }
        if (keyHash === hashApiKey(OTHER_PROJECT_RAW_KEY)) {
          return { id: "key_2", projectId: "proj_2", rateLimitRpm, revokedAt: null };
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
});
