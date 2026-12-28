import { createHash, randomBytes } from "node:crypto";
import { SESSION_MAX_AGE_SECONDS } from "./session-cookie.js";

export interface SessionStore {
  create: (userId: string) => Promise<string>;
  resolve: (token: string | undefined) => Promise<string | null>;
  revoke: (token: string | undefined) => Promise<void>;
}

export interface SessionKeyValueClient {
  set: (key: string, value: string, mode: "EX", seconds: number) => Promise<unknown>;
  get: (key: string) => Promise<string | null>;
  del: (key: string) => Promise<unknown>;
}

function sessionKey(token: string): string {
  return `session:${createHash("sha256").update(token).digest("hex")}`;
}

export function createRedisSessionStore(
  client: SessionKeyValueClient,
  ttlSeconds: number = SESSION_MAX_AGE_SECONDS,
): SessionStore {
  return {
    async create(userId) {
      const token = randomBytes(32).toString("base64url");
      await client.set(sessionKey(token), userId, "EX", ttlSeconds);
      return token;
    },
    async resolve(token) {
      return token ? client.get(sessionKey(token)) : null;
    },
    async revoke(token) {
      if (token) {
        await client.del(sessionKey(token));
      }
    },
  };
}
