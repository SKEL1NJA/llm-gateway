import { describe, expect, it } from "vitest";
import { createRedisSessionStore } from "../src/lib/session-store.js";
import { createFakeRedis } from "./helpers/fake-redis.js";


describe("redis session store", () => {
  it("creates an opaque token that resolves to the user", async () => {
    const { client } = createFakeRedis();
    const store = createRedisSessionStore(client);

    const token = await store.create("user_1");

    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await store.resolve(token)).toBe("user_1");
  });

  it("issues a different token each time", async () => {
    const { client } = createFakeRedis();
    const store = createRedisSessionStore(client);

    expect(await store.create("user_1")).not.toBe(await store.create("user_1"));
  });

  it("stores only a hash of the token, with a TTL", async () => {
    const { client, data } = createFakeRedis();
    const store = createRedisSessionStore(client, 3600);

    const token = await store.create("user_1");

    const [key, entry] = Array.from(data.entries())[0]!;
    expect(key).toMatch(/^session:[a-f0-9]{64}$/);
    expect(key).not.toContain(token);
    expect(entry.ttl).toBe(3600);
  });

  it("revokes a session so it no longer resolves", async () => {
    const { client } = createFakeRedis();
    const store = createRedisSessionStore(client);
    const token = await store.create("user_1");

    await store.revoke(token);

    expect(await store.resolve(token)).toBeNull();
  });

  it("returns null for unknown or missing tokens and ignores empty revokes", async () => {
    const { client } = createFakeRedis();
    const store = createRedisSessionStore(client);

    expect(await store.resolve("nope")).toBeNull();
    expect(await store.resolve(undefined)).toBeNull();
    await expect(store.revoke(undefined)).resolves.toBeUndefined();
  });
});
