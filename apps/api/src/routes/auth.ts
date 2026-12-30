import type { FastifyPluginAsync, FastifyReply } from "fastify";
import { z } from "zod";
import { AppError } from "../lib/errors.js";
import { hashPassword, verifyPassword } from "../lib/password.js";
import type { SessionStore } from "../lib/session-store.js";
import {
  CSRF_COOKIE,
  SESSION_COOKIE,
  csrfCookieOptions,
  generateCsrfToken,
  sessionCookieOptions,
} from "../lib/session-cookie.js";
import type { RateLimitStore } from "../services/rate-limit.service.js";

const LOGIN_RATE_LIMIT_MAX = 10;
const LOGIN_RATE_LIMIT_WINDOW_SECONDS = 15 * 60;

export interface AuthUser {
  id: string;
  email: string;
  passwordHash: string;
}

export interface AuthDeps {
  sessionStore: SessionStore;
  rateLimitStore?: RateLimitStore;
  findUserByEmail: (email: string) => Promise<AuthUser | null>;
  findUserById: (id: string) => Promise<{ id: string; email: string } | null>;
  createUser: (email: string, passwordHash: string) => Promise<{ id: string; email: string }>;
}

export interface AuthRoutesOptions {
  deps: AuthDeps;
  secureCookies: boolean;
  allowPublicRegistration?: boolean;
}

const authBodySchema = z.object({
  email: z.string().email().transform((e) => e.trim().toLowerCase()),
  password: z.string().min(8).max(128),
});

export const authRoutes: FastifyPluginAsync<AuthRoutesOptions> = async (
  app,
  { deps, secureCookies, allowPublicRegistration = true },
) => {
  async function startSession(reply: FastifyReply, userId: string) {
    reply.setCookie(
      SESSION_COOKIE,
      await deps.sessionStore.create(userId),
      sessionCookieOptions(secureCookies),
    );
    reply.setCookie(CSRF_COOKIE, generateCsrfToken(), csrfCookieOptions(secureCookies));
  }
  app.post("/v1/auth/register", async (request, reply) => {
    if (!allowPublicRegistration) {
      throw new AppError(403, "FORBIDDEN", "Public registration is disabled.");
    }

    const body = authBodySchema.parse(request.body);
    const existing = await deps.findUserByEmail(body.email);
    if (existing) {
      throw new AppError(409, "CONFLICT", "Email is already registered.");
    }

    const user = await deps.createUser(body.email, hashPassword(body.password));
    await startSession(reply, user.id);

    return reply.code(201).send({ data: { id: user.id, email: user.email } });
  });

  app.post("/v1/auth/login", async (request, reply) => {
    if (deps.rateLimitStore) {
      const nowSeconds = Math.floor(Date.now() / 1000);
      const windowId = Math.floor(nowSeconds / LOGIN_RATE_LIMIT_WINDOW_SECONDS);
      const resetAt = (windowId + 1) * LOGIN_RATE_LIMIT_WINDOW_SECONDS;
      const key = `login:ratelimit:${request.ip}:${windowId}`;
      const count = await deps.rateLimitStore.increment(
        key,
        LOGIN_RATE_LIMIT_WINDOW_SECONDS,
      );
      const remaining = Math.max(0, LOGIN_RATE_LIMIT_MAX - count);

      reply.header("X-RateLimit-Limit", String(LOGIN_RATE_LIMIT_MAX));
      reply.header("X-RateLimit-Remaining", String(remaining));
      reply.header("X-RateLimit-Reset", String(resetAt));

      if (count > LOGIN_RATE_LIMIT_MAX) {
        reply.header("Retry-After", String(Math.max(1, resetAt - nowSeconds)));
        throw new AppError(
          429,
          "RATE_LIMIT_EXCEEDED",
          "Too many login attempts. Please try again later.",
        );
      }
    }

    const body = authBodySchema.parse(request.body);
    const user = await deps.findUserByEmail(body.email);

    if (!user || !verifyPassword(body.password, user.passwordHash)) {
      throw new AppError(401, "UNAUTHORIZED", "Invalid email or password.");
    }

    await startSession(reply, user.id);

    return { data: { id: user.id, email: user.email } };
  });

  app.post("/v1/auth/logout", async (request, reply) => {
    await deps.sessionStore.revoke(request.cookies[SESSION_COOKIE]);
    reply.clearCookie(SESSION_COOKIE, { path: "/" });
    reply.clearCookie(CSRF_COOKIE, { path: "/" });
    return reply.code(204).send();
  });

  app.get("/v1/auth/me", async (request) => {
    const token = request.cookies[SESSION_COOKIE];
    const userId = await deps.sessionStore.resolve(token);
    if (!userId) {
      throw new AppError(401, "UNAUTHORIZED", "Authentication required.");
    }

    const user = await deps.findUserById(userId);
    if (!user) {
      throw new AppError(401, "UNAUTHORIZED", "Authentication required.");
    }

    return { data: user };
  });
};
