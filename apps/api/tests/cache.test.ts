import { describe, expect, it } from "vitest";
import {
  buildCacheKey,
  getCachedResponse,
  setCachedResponse,
  type CacheStore,
} from "../src/services/cache.service.js";

function createFakeCacheStore(): CacheStore {
  const data = new Map<string, string>();
  return {
    async get(key) {
      return data.get(key) ?? null;
    },
    async set(key, value) {
      data.set(key, value);
    },
  };
}

describe("cache service", () => {
  it("builds deterministic cache keys for identical inputs", () => {
    const keyA = buildCacheKey({
      projectId: "proj_1",
      model: "llama-3.3-70b-versatile",
      messages: [{ role: "user", content: "Hello" }],
      temperature: 0.2,
    });
    const keyB = buildCacheKey({
      projectId: "proj_1",
      model: "llama-3.3-70b-versatile",
      messages: [{ role: "user", content: "Hello" }],
      temperature: 0.2,
    });

    expect(keyA).toBe(keyB);
    expect(keyA).toMatch(/^cache:llm:[a-f0-9]{64}$/);
  });

  it("produces different keys across different projects", () => {
    const keyA = buildCacheKey({
      projectId: "proj_1",
      model: "llama-3.3-70b-versatile",
      messages: [{ role: "user", content: "Hello" }],
    });
    const keyB = buildCacheKey({
      projectId: "proj_2",
      model: "llama-3.3-70b-versatile",
      messages: [{ role: "user", content: "Hello" }],
    });

    expect(keyA).not.toBe(keyB);
  });

  it("produces different keys when parameters change", () => {
    const keyA = buildCacheKey({
      projectId: "proj_1",
      model: "llama-3.3-70b-versatile",
      messages: [{ role: "user", content: "Hello" }],
      temperature: 0.2,
    });
    const keyB = buildCacheKey({
      projectId: "proj_1",
      model: "llama-3.3-70b-versatile",
      messages: [{ role: "user", content: "Hello" }],
      temperature: 0.9,
    });

    expect(keyA).not.toBe(keyB);
  });

  it("returns null on miss and deserializes on hit", async () => {
    const store = createFakeCacheStore();
    const key = buildCacheKey({
      projectId: "proj_1",
      model: "llama-3.3-70b-versatile",
      messages: [{ role: "user", content: "Hi" }],
    });

    const miss = await getCachedResponse(store, key);
    expect(miss).toBeNull();

    await setCachedResponse(store, key, { reply: "Hey there!" }, 60);
    const hit = await getCachedResponse<{ reply: string }>(store, key);
    expect(hit).toEqual({ reply: "Hey there!" });
  });
});
