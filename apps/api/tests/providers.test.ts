import { describe, expect, it, vi } from "vitest";
import { AppError } from "../src/lib/errors.js";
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
});
