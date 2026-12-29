import type { Env } from "../config/env.js";
import { OpenAiCompatibleProvider } from "./openai-compatible.provider.js";
import type { LlmProvider } from "./types.js";

export type ProviderRegistry = Map<string, LlmProvider>;

export function createProviderRegistry(
  env: Pick<Env, "GROQ_API_KEY" | "OPENROUTER_API_KEY" | "GEMINI_API_KEY">,
  fetchFn?: typeof fetch,
): ProviderRegistry {
  const registry: ProviderRegistry = new Map();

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
