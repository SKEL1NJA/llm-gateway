import { describe, expect, it, vi } from "vitest";
import { loadEnv } from "../src/config/env.js";
import { AppError } from "../src/lib/errors.js";
import { MockProvider } from "../src/providers/mock.provider.js";
import { OpenAiCompatibleProvider } from "../src/providers/openai-compatible.provider.js";
import { createProviderRegistry } from "../src/providers/registry.js";

const sampleResponse = {
  id: "chatcmpl_1",
  object: "chat.completion" as const,
  created: 1_766_650_000,
  model: "meta-llama/llama-3.3-70b-instruct:free",
  choices: [
    {
      index: 0,
      message: { role: "assistant" as const, content: "Hello!" },
      finish_reason: "stop",
    },
  ],
  usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 },
};

describe("OpenAiCompatibleProvider", () => {
  it("sends POST /chat/completions with Bearer auth and returns parsed response", async () => {
    const fetchFn = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => sampleResponse,
    });

    const provider = new OpenAiCompatibleProvider({
      name: "openrouter",
      baseUrl: "https://openrouter.ai/api/v1",
      apiKey: "test-key",
      allowedModelSuffix: ":free",
      fetchFn: fetchFn as unknown as typeof fetch,
    });

    const result = await provider.chatCompletion({
      model: "meta-llama/llama-3.3-70b-instruct:free",
      messages: [{ role: "user", content: "Hi" }],
      temperature: 0.2,
    });

    expect(result).toEqual(sampleResponse);
    expect(fetchFn).toHaveBeenCalledWith(
      "https://openrouter.ai/api/v1/chat/completions",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: "Bearer test-key",
        }),
      }),
    );
  });

  it("rejects non-free OpenRouter models before calling fetch", async () => {
    const fetchFn = vi.fn();
    const provider = new OpenAiCompatibleProvider({
      name: "openrouter",
      baseUrl: "https://openrouter.ai/api/v1",
      apiKey: "test-key",
      allowedModelSuffix: ":free",
      fetchFn: fetchFn as unknown as typeof fetch,
    });

    await expect(
      provider.chatCompletion({
        model: "openai/gpt-4o",
        messages: [{ role: "user", content: "Hi" }],
      }),
    ).rejects.toThrow(AppError);

    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("throws 502 UPSTREAM_PROVIDER_ERROR on non-2xx responses", async () => {
    const fetchFn = vi.fn().mockResolvedValue({ ok: false, status: 503 });
    const provider = new OpenAiCompatibleProvider({
      name: "gemini",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
      apiKey: "test-key",
      fetchFn: fetchFn as unknown as typeof fetch,
    });

    await expect(
      provider.chatCompletion({
        model: "gemini-2.5-flash",
        messages: [{ role: "user", content: "Hi" }],
      }),
    ).rejects.toThrow(AppError);
  });

  it("sends stream_options.include_usage on streaming calls when enabled and forwards external abort signal", async () => {
    let capturedSignal: AbortSignal | undefined;
    let capturedBody: Record<string, unknown> | undefined;

    const fetchFn = vi.fn().mockImplementation(async (_url: string, init?: RequestInit) => {
      capturedSignal = init?.signal ?? undefined;
      capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return {
        ok: true,
        body: new ReadableStream<Uint8Array>({
          start(controller) {
            controller.close();
          },
        }),
      };
    });

    const provider = new OpenAiCompatibleProvider({
      name: "groq",
      baseUrl: "https://api.groq.com/openai/v1",
      apiKey: "test-key",
      includeUsageInStream: true,
      fetchFn: fetchFn as unknown as typeof fetch,
    });

    const abortController = new AbortController();
    await provider.chatCompletionStream(
      {
        model: "llama-3.3-70b-versatile",
        messages: [{ role: "user", content: "Stream hi" }],
        stream: true,
      },
      abortController.signal,
    );

    expect(capturedBody).toMatchObject({
      stream: true,
      stream_options: { include_usage: true },
    });
    expect(capturedSignal?.aborted).toBe(false);
    abortController.abort();
    expect(capturedSignal?.aborted).toBe(true);
  });

  it("omits stream_options by default when includeUsageInStream is off", async () => {
    let capturedBody: Record<string, unknown> | undefined;

    const fetchFn = vi.fn().mockImplementation(async (_url: string, init?: RequestInit) => {
      capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return {
        ok: true,
        body: new ReadableStream<Uint8Array>({
          start(controller) {
            controller.close();
          },
        }),
      };
    });

    const provider = new OpenAiCompatibleProvider({
      name: "openrouter",
      baseUrl: "https://openrouter.ai/api/v1",
      apiKey: "test-key",
      fetchFn: fetchFn as unknown as typeof fetch,
    });

    await provider.chatCompletionStream({
      model: "meta-llama/llama-3.3-70b-instruct:free",
      messages: [{ role: "user", content: "Stream hi" }],
      stream: true,
    });

    expect(capturedBody).toMatchObject({ stream: true });
    expect(capturedBody).not.toHaveProperty("stream_options");
  });
});

describe("createProviderRegistry", () => {
  it("skips providers without keys and enables them when keys are set", () => {
    const withoutGroq = createProviderRegistry({
      GROQ_API_KEY: undefined,
      OPENROUTER_API_KEY: "or-key",
      GEMINI_API_KEY: "gem-key",
    });

    expect(Array.from(withoutGroq.keys())).toEqual(["openrouter", "gemini"]);

    const withAll = createProviderRegistry({
      GROQ_API_KEY: "groq-key",
      OPENROUTER_API_KEY: "or-key",
      GEMINI_API_KEY: "gem-key",
    });

    expect(Array.from(withAll.keys())).toEqual(["groq", "openrouter", "gemini"]);
  });

  it("enables stream_options.include_usage for groq and gemini, and omits it for openrouter", async () => {
    const bodies = new Map<string, Record<string, unknown>>();
    const fetchFn = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      if (url.includes("groq.com")) bodies.set("groq", body);
      if (url.includes("openrouter.ai")) bodies.set("openrouter", body);
      if (url.includes("googleapis.com")) bodies.set("gemini", body);
      return {
        ok: true,
        body: new ReadableStream<Uint8Array>({
          start(controller) {
            controller.close();
          },
        }),
      };
    });

    const registry = createProviderRegistry(
      {
        GROQ_API_KEY: "groq-key",
        OPENROUTER_API_KEY: "or-key",
        GEMINI_API_KEY: "gem-key",
      },
      fetchFn as unknown as typeof fetch,
    );

    await registry.get("groq")!.chatCompletionStream!({
      model: "llama-3.3-70b-versatile",
      messages: [{ role: "user", content: "hi" }],
      stream: true,
    });
    await registry.get("gemini")!.chatCompletionStream!({
      model: "gemini-2.5-flash",
      messages: [{ role: "user", content: "hi" }],
      stream: true,
    });
    await registry.get("openrouter")!.chatCompletionStream!({
      model: "meta-llama/llama-3.3-70b-instruct:free",
      messages: [{ role: "user", content: "hi" }],
      stream: true,
    });

    expect(bodies.get("groq")?.stream_options).toEqual({ include_usage: true });
    expect(bodies.get("gemini")?.stream_options).toEqual({ include_usage: true });
    expect(bodies.get("openrouter")).not.toHaveProperty("stream_options");
  });

  it("isolates the registry to only the mock provider when ENABLE_MOCK_PROVIDER is true in non-production", () => {
    const registry = createProviderRegistry({
      NODE_ENV: "test",
      ENABLE_MOCK_PROVIDER: true,
      GROQ_API_KEY: "groq-key",
      OPENROUTER_API_KEY: "or-key",
      GEMINI_API_KEY: "gem-key",
    });

    expect(Array.from(registry.keys())).toEqual(["mock"]);
  });

  it("never registers the mock provider by default or in production", () => {
    const defaultRegistry = createProviderRegistry({
      NODE_ENV: "development",
      ENABLE_MOCK_PROVIDER: false,
      GROQ_API_KEY: "groq-key",
    });
    expect(Array.from(defaultRegistry.keys())).toEqual(["groq"]);

    const prodRegistry = createProviderRegistry({
      NODE_ENV: "production",
      ENABLE_MOCK_PROVIDER: true,
      GROQ_API_KEY: "groq-key",
    });
    expect(Array.from(prodRegistry.keys())).toEqual(["groq"]);
  });
});

describe("MockProvider and env guards", () => {
  const baseEnv = {
    DATABASE_URL: "postgresql://gateway:pw@localhost:5432/llm_gateway",
    REDIS_URL: "redis://localhost:6379",
    CORS_ORIGIN: "http://localhost:5173",
  };

  it("defaults ENABLE_MOCK_PROVIDER to false and rejects enabling it in production", () => {
    const parsedDefault = loadEnv({ ...baseEnv });
    expect(parsedDefault.ENABLE_MOCK_PROVIDER).toBe(false);
    expect(parsedDefault.MOCK_PROVIDER_LATENCY_MS).toBe(0);

    const parsedTest = loadEnv({
      ...baseEnv,
      NODE_ENV: "test",
      ENABLE_MOCK_PROVIDER: "true",
      MOCK_PROVIDER_LATENCY_MS: "5",
    });
    expect(parsedTest.ENABLE_MOCK_PROVIDER).toBe(true);
    expect(parsedTest.MOCK_PROVIDER_LATENCY_MS).toBe(5);

    expect(() =>
      loadEnv({
        ...baseEnv,
        NODE_ENV: "production",
        ENABLE_MOCK_PROVIDER: "true",
      }),
    ).toThrow(/Mock provider cannot be enabled when NODE_ENV is production/);
  });

  it("returns deterministic OpenAI-compatible completions and SSE usage streams", async () => {
    const provider = new MockProvider();

    const completion = await provider.chatCompletion({
      model: "mock/load-test",
      messages: [{ role: "user", content: "Hello load test" }],
    });

    expect(completion.object).toBe("chat.completion");
    expect(completion.model).toBe("mock/load-test");
    expect(completion.choices[0]?.message.content).toContain("Mock completion");
    expect(completion.usage.total_tokens).toBe(
      completion.usage.prompt_tokens + completion.usage.completion_tokens,
    );

    const stream = await provider.chatCompletionStream({
      model: "mock/load-test",
      messages: [{ role: "user", content: "Stream load test" }],
      stream: true,
    });

    const decoder = new TextDecoder();
    const reader = stream.getReader();
    let raw = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      raw += decoder.decode(value, { stream: true });
    }

    expect(raw).toContain("Mock ");
    expect(raw).toContain('"usage"');
    expect(raw).toContain("data: [DONE]\n\n");
  });
});
