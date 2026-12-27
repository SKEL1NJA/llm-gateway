export interface RateLimitStore {
  increment(key: string, ttlSeconds: number): Promise<number>;
}

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAt: number;
}

const WINDOW_SECONDS = 60;

export async function checkRateLimit(
  store: RateLimitStore,
  apiKeyId: string,
  limitRpm: number,
  nowMs: number = Date.now(),
): Promise<RateLimitResult> {
  const nowSeconds = Math.floor(nowMs / 1000);
  const windowId = Math.floor(nowSeconds / WINDOW_SECONDS);
  const resetAt = (windowId + 1) * WINDOW_SECONDS;
  const key = `ratelimit:${apiKeyId}:${windowId}`;

  const count = await store.increment(key, WINDOW_SECONDS);
  const remaining = Math.max(0, limitRpm - count);

  return {
    allowed: count <= limitRpm,
    limit: limitRpm,
    remaining,
    resetAt,
  };
}
