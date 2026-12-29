import { createHash } from "node:crypto";

export interface CacheStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
}

export interface CacheKeyInput {
  projectId: string;
  model: string;
  messages: Array<{ role: string; content: string }>;
  temperature?: number;
  max_tokens?: number;
}

const DEFAULT_TTL_SECONDS = 300;

export function buildCacheKey(input: CacheKeyInput): string {
  const normalized = JSON.stringify({
    projectId: input.projectId,
    model: input.model,
    messages: input.messages,
    temperature: input.temperature ?? null,
    max_tokens: input.max_tokens ?? null,
  });

  const digest = createHash("sha256").update(normalized).digest("hex");
  return `cache:llm:${digest}`;
}

export async function getCachedResponse<T>(
  store: CacheStore,
  key: string,
): Promise<T | null> {
  const raw = await store.get(key);
  if (!raw) {
    return null;
  }
  return JSON.parse(raw) as T;
}

export async function setCachedResponse<T>(
  store: CacheStore,
  key: string,
  value: T,
  ttlSeconds: number = DEFAULT_TTL_SECONDS,
): Promise<void> {
  await store.set(key, JSON.stringify(value), ttlSeconds);
}
