import type { SessionKeyValueClient } from "../../src/lib/session-store.js";

export function createFakeRedis() {
  const data = new Map<string, { value: string; ttl: number }>();
  const client: SessionKeyValueClient = {
    set: async (key, value, _mode, seconds) => {
      data.set(key, { value, ttl: seconds });
    },
    get: async (key) => data.get(key)?.value ?? null,
    del: async (key) => {
      data.delete(key);
    },
  };
  return { client, data };
}
