import { describe, expect, it } from "vitest";
import {
  checkRateLimit,
  type RateLimitStore,
} from "../src/services/rate-limit.service.js";

function createFakeStore(): RateLimitStore {
  const counts = new Map<string, number>();
  return {
    async increment(key) {
      const next = (counts.get(key) ?? 0) + 1;
      counts.set(key, next);
      return next;
    },
  };
}

describe("rate-limit service", () => {
  it("allows requests within the limit and decrements remaining", async () => {
    const store = createFakeStore();
    const fixedNow = 1_766_650_000_000;

    const first = await checkRateLimit(store, "key_1", 2, fixedNow);
    const second = await checkRateLimit(store, "key_1", 2, fixedNow);

    expect(first.allowed).toBe(true);
    expect(first.remaining).toBe(1);
    expect(second.allowed).toBe(true);
    expect(second.remaining).toBe(0);
  });

  it("blocks requests once the limit is exceeded", async () => {
    const store = createFakeStore();
    const fixedNow = 1_766_650_000_000;

    await checkRateLimit(store, "key_1", 2, fixedNow);
    await checkRateLimit(store, "key_1", 2, fixedNow);
    const third = await checkRateLimit(store, "key_1", 2, fixedNow);

    expect(third.allowed).toBe(false);
    expect(third.remaining).toBe(0);
  });

  it("resets in the next minute window", async () => {
    const store = createFakeStore();
    const minuteOne = 1_766_650_000_000;
    const minuteTwo = minuteOne + 60_000;

    await checkRateLimit(store, "key_1", 1, minuteOne);
    const blocked = await checkRateLimit(store, "key_1", 1, minuteOne);
    const nextWindow = await checkRateLimit(store, "key_1", 1, minuteTwo);

    expect(blocked.allowed).toBe(false);
    expect(nextWindow.allowed).toBe(true);
    expect(nextWindow.remaining).toBe(0);
  });
});
