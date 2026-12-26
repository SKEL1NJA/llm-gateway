import { describe, expect, it } from "vitest";
import { generateApiKey, hashApiKey } from "../src/lib/api-key.js";

describe("api-key helpers", () => {
  it("generates a prefixed random key with matching hash", () => {
    const generated = generateApiKey();

    expect(generated.rawKey).toMatch(/^lgw_live_/);
    expect(generated.keyPrefix).toBe(generated.rawKey.slice(0, 16));
    expect(generated.keyHash).toHaveLength(64);
    expect(generated.keyHash).toBe(hashApiKey(generated.rawKey));
  });

  it("generates unique keys on each call", () => {
    const first = generateApiKey();
    const second = generateApiKey();

    expect(first.rawKey).not.toBe(second.rawKey);
    expect(first.keyHash).not.toBe(second.keyHash);
  });

  it("produces deterministic SHA-256 hex hashes", () => {
    const hashA = hashApiKey("lgw_live_example");
    const hashB = hashApiKey("lgw_live_example");

    expect(hashA).toBe(hashB);
    expect(hashA).toMatch(/^[a-f0-9]{64}$/);
  });
});
