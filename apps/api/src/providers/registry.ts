import type { Env } from "../config/env.js";
import { MockProvider } from "./mock.provider.js";
import { OpenAiCompatibleProvider } from "./openai-compatible.provider.js";
import type { LlmProvider } from "./types.js";

export type ProviderRegistry = Map<string, LlmProvider>;

export interface ProviderRegistryEnv {
  NODE_ENV?: Env["NODE_ENV"];
  GROQ_API_KEY?: string;
  OPENROUTER_API_KEY?: string;
  GEMINI_API_KEY?: string;
  ENABLE_MOCK_PROVIDER?: boolean;
  MOCK_PROVIDER_LATENCY_MS?: number;
}

export function createProviderRegistry(
  env: ProviderRegistryEnv,
  fetchFn?: typeof fetch,
): ProviderRegistry {
  const registry: ProviderRegistry = new Map();

  if (env.ENABLE_MOCK_PROVIDER === true && env.NODE_ENV !== "production") {
    registry.set(
      "mock",
      new MockProvider({ latencyMs: env.MOCK_PROVIDER_LATENCY_MS ?? 0 }),
    );
    return registry;
  }

  if (env.GROQ_API_KEY) {
    registry.set(
      "groq",
      new OpenAiCompatibleProvider({
        name: "groq",
        baseUrl: "https://api.groq.com/openai/v1",
        apiKey: env.GROQ_API_KEY,
        includeUsageInStream: true,
        fetchFn,
      }),
    );
  }

  if (env.OPENROUTER_API_KEY) {
    registry.set(
      "openrouter",
      new OpenAiCompatibleProvider({
        name: "openrouter",
        baseUrl: "https://openrouter.ai/api/v1",
        apiKey: env.OPENROUTER_API_KEY,
        allowedModelSuffix: ":free",
        includeUsageInStream: false,
        fetchFn,
      }),
    );
  }

  if (env.GEMINI_API_KEY) {
    registry.set(
      "gemini",
      new OpenAiCompatibleProvider({
        name: "gemini",
        baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
        apiKey: env.GEMINI_API_KEY,
        includeUsageInStream: true,
        fetchFn,
      }),
    );
  }

  return registry;
}
