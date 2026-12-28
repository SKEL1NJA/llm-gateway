import { timingSafeEqual } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { AppError } from "../lib/errors.js";
import { CSRF_COOKIE, CSRF_HEADER, SESSION_COOKIE } from "../lib/session-cookie.js";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function tokensMatch(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function registerCsrfProtection(app: FastifyInstance) {
  app.addHook("onRequest", async (request) => {
    if (SAFE_METHODS.has(request.method) || !request.cookies[SESSION_COOKIE]) {
      return;
    }

    const cookieToken = request.cookies[CSRF_COOKIE];
    const headerToken = request.headers[CSRF_HEADER];

    if (
      !cookieToken ||
      typeof headerToken !== "string" ||
      !tokensMatch(cookieToken, headerToken)
    ) {
      throw new AppError(403, "FORBIDDEN", "Missing or invalid CSRF token.");
    }
  });
}
