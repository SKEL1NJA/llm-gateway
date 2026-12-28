import { randomBytes } from "node:crypto";
import type { CookieSerializeOptions } from "@fastify/cookie";

export const SESSION_COOKIE = "lgw_session";
export const CSRF_COOKIE = "lgw_csrf";
export const CSRF_HEADER = "x-csrf-token";
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 7;

export function sessionCookieOptions(secure: boolean): CookieSerializeOptions {
  return {
    httpOnly: true,
    secure,
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_MAX_AGE_SECONDS,
  };
}

export function csrfCookieOptions(secure: boolean): CookieSerializeOptions {
  return { ...sessionCookieOptions(secure), httpOnly: false };
}

export function generateCsrfToken(): string {
  return randomBytes(32).toString("base64url");
}
