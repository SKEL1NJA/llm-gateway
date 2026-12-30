import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { createRedisSessionStore } from "../src/lib/session-store.js";
import type { AuthDeps, AuthUser } from "../src/routes/auth.js";
import { createFakeRedis } from "./helpers/fake-redis.js";

function createTestAuthDeps(): AuthDeps {
  const users = new Map<string, AuthUser>();
  let seq = 0;
  return {
    sessionStore: createRedisSessionStore(createFakeRedis().client),
    findUserByEmail: async (email) =>
      Array.from(users.values()).find((u) => u.email === email) ?? null,
    findUserById: async (id) => {
      const user = users.get(id);
      return user ? { id: user.id, email: user.email } : null;
    },
    createUser: async (email, passwordHash) => {
      const user = { id: `user_${++seq}`, email, passwordHash };
      users.set(user.id, user);
      return { id: user.id, email: user.email };
    },
  };
}

const credentials = { email: "dev@example.com", password: "correct-horse-battery" };

describe("auth routes", () => {
  let app: Awaited<ReturnType<typeof buildApp>> | undefined;

  afterEach(async () => {
    if (app) {
      await app.close();
      app = undefined;
    }
  });

  it("sets an httpOnly SameSite session cookie and never returns the token in the body", async () => {
    app = await buildApp({ logLevel: "silent", auth: createTestAuthDeps() });

    const response = await app.inject({
      method: "POST",
      url: "/v1/auth/register",
      payload: credentials,
    });

    expect(response.statusCode).toBe(201);
    expect(response.json().data).toEqual({ id: "user_1", email: credentials.email });
    const session = response.cookies.find((c) => c.name === "lgw_session");
    expect(session?.httpOnly).toBe(true);
    expect(session?.sameSite).toBe("Lax");
    expect(session?.path).toBe("/");
    const csrf = response.cookies.find((c) => c.name === "lgw_csrf");
    expect(csrf?.value).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(csrf?.httpOnly).toBeUndefined();
    expect(csrf?.sameSite).toBe("Lax");
  });

  it("marks the cookie Secure when secureCookies is enabled", async () => {
    app = await buildApp({
      logLevel: "silent",
      auth: createTestAuthDeps(),
      secureCookies: true,
    });

    const response = await app.inject({
      method: "POST",
      url: "/v1/auth/register",
      payload: credentials,
    });

    expect(response.cookies.find((c) => c.name === "lgw_session")?.secure).toBe(true);
  });

  it("logs in and resolves the current user from the cookie only", async () => {
    app = await buildApp({ logLevel: "silent", auth: createTestAuthDeps() });
    await app.inject({ method: "POST", url: "/v1/auth/register", payload: credentials });

    const login = await app.inject({
      method: "POST",
      url: "/v1/auth/login",
      payload: credentials,
    });
    const token = login.cookies.find((c) => c.name === "lgw_session")!.value;

    const me = await app.inject({
      method: "GET",
      url: "/v1/auth/me",
      cookies: { lgw_session: token },
    });
    expect(me.statusCode).toBe(200);
    expect(me.json().data.email).toBe(credentials.email);

    const bearer = await app.inject({
      method: "GET",
      url: "/v1/auth/me",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(bearer.statusCode).toBe(401);
  });

  it("rejects a wrong password with the standard error shape", async () => {
    app = await buildApp({ logLevel: "silent", auth: createTestAuthDeps() });
    await app.inject({ method: "POST", url: "/v1/auth/register", payload: credentials });

    const response = await app.inject({
      method: "POST",
      url: "/v1/auth/login",
      payload: { ...credentials, password: "wrong-password" },
    });

    expect(response.statusCode).toBe(401);
    expect(response.json().error.code).toBe("UNAUTHORIZED");
    expect(response.cookies).toHaveLength(0);
  });

  it("logs out by expiring both cookies and requires the CSRF token", async () => {
    app = await buildApp({ logLevel: "silent", auth: createTestAuthDeps() });
    const register = await app.inject({
      method: "POST",
      url: "/v1/auth/register",
      payload: credentials,
    });
    const session = register.cookies.find((c) => c.name === "lgw_session")!.value;
    const csrf = register.cookies.find((c) => c.name === "lgw_csrf")!.value;
    const cookies = { lgw_session: session, lgw_csrf: csrf };

    const blocked = await app.inject({ method: "POST", url: "/v1/auth/logout", cookies });
    expect(blocked.statusCode).toBe(403);

    const response = await app.inject({
      method: "POST",
      url: "/v1/auth/logout",
      cookies,
      headers: { "x-csrf-token": csrf },
    });

    expect(response.statusCode).toBe(204);
    const afterLogout = await app.inject({ method: "GET", url: "/v1/auth/me", cookies });
    expect(afterLogout.statusCode).toBe(401);

    for (const name of ["lgw_session", "lgw_csrf"]) {
      const cleared = response.cookies.find((c) => c.name === name);
      expect(cleared?.value).toBe("");
      expect(cleared?.expires?.getTime()).toBeLessThanOrEqual(Date.now());
    }
  });

  it("allows logout without a session so stale clients can always clear state", async () => {
    app = await buildApp({ logLevel: "silent", auth: createTestAuthDeps() });

    const response = await app.inject({ method: "POST", url: "/v1/auth/logout" });

    expect(response.statusCode).toBe(204);
  });

  it("blocks registration when allowPublicRegistration is false", async () => {
    app = await buildApp({
      logLevel: "silent",
      auth: createTestAuthDeps(),
      allowPublicRegistration: false,
    });

    const response = await app.inject({
      method: "POST",
      url: "/v1/auth/register",
      payload: credentials,
    });

    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe("FORBIDDEN");
  });

  it("rate limits login attempts per IP", async () => {
    const counts = new Map<string, number>();
    const auth = createTestAuthDeps();
    auth.rateLimitStore = {
      async increment(key) {
        const next = (counts.get(key) ?? 0) + 1;
        counts.set(key, next);
        return next;
      },
    };
    app = await buildApp({ logLevel: "silent", auth });

    for (let i = 0; i < 10; i++) {
      const attempt = await app.inject({
        method: "POST",
        url: "/v1/auth/login",
        payload: { ...credentials, password: "wrong-password" },
      });
      expect(attempt.statusCode).toBe(401);
    }

    const blocked = await app.inject({
      method: "POST",
      url: "/v1/auth/login",
      payload: { ...credentials, password: "wrong-password" },
    });

    expect(blocked.statusCode).toBe(429);
    expect(blocked.json().error.code).toBe("RATE_LIMIT_EXCEEDED");
    expect(blocked.headers["x-ratelimit-limit"]).toBe("10");
    expect(blocked.headers["x-ratelimit-remaining"]).toBe("0");
    expect(Number(blocked.headers["retry-after"])).toBeGreaterThanOrEqual(1);
  });
});
