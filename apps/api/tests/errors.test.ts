import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { buildApp } from "../src/app.js";
import { AppError } from "../src/lib/errors.js";

describe("error handling and request IDs", () => {
  let app: Awaited<ReturnType<typeof buildApp>> | undefined;

  afterEach(async () => {
    if (app) {
      await app.close();
      app = undefined;
    }
  });

  it("adds a generated X-Request-Id header when none is provided", async () => {
    app = await buildApp({ logLevel: "silent" });

    const response = await app.inject({ method: "GET", url: "/health/live" });

    expect(response.headers["x-request-id"]).toMatch(/^req_/);
  });

  it("reuses a valid incoming X-Request-Id header", async () => {
    app = await buildApp({ logLevel: "silent" });

    const response = await app.inject({
      method: "GET",
      url: "/health/live",
      headers: { "x-request-id": "req_custom_123" },
    });

    expect(response.headers["x-request-id"]).toBe("req_custom_123");
  });

  it("returns consistent 404 format for unknown routes", async () => {
    app = await buildApp({ logLevel: "silent" });

    const response = await app.inject({ method: "GET", url: "/does-not-exist" });
    const body = response.json();

    expect(response.statusCode).toBe(404);
    expect(body.error.code).toBe("NOT_FOUND");
    expect(body.error.requestId).toBe(response.headers["x-request-id"]);
  });

  it("formats AppError responses consistently", async () => {
    app = await buildApp({ logLevel: "silent" });
    app.get("/test/app-error", async () => {
      throw new AppError(429, "RATE_LIMIT_EXCEEDED", "Too many requests.", {
        limit: 60,
      });
    });

    const response = await app.inject({ method: "GET", url: "/test/app-error" });
    const body = response.json();

    expect(response.statusCode).toBe(429);
    expect(body).toEqual({
      error: {
        code: "RATE_LIMIT_EXCEEDED",
        message: "Too many requests.",
        requestId: response.headers["x-request-id"],
        details: { limit: 60 },
      },
    });
  });

  it("formats ZodError responses as 400 VALIDATION_ERROR", async () => {
    app = await buildApp({ logLevel: "silent" });
    app.get("/test/zod-error", async () => {
      z.object({ name: z.string() }).parse({});
    });

    const response = await app.inject({ method: "GET", url: "/test/zod-error" });
    const body = response.json();

    expect(response.statusCode).toBe(400);
    expect(body.error.code).toBe("VALIDATION_ERROR");
    expect(body.error.details.issues.length).toBeGreaterThan(0);
  });

  it("hides details on unexpected 500 errors", async () => {
    app = await buildApp({ logLevel: "silent" });
    app.get("/test/boom", async () => {
      throw new Error("secret db password leaked here");
    });

    const response = await app.inject({ method: "GET", url: "/test/boom" });
    const body = response.json();

    expect(response.statusCode).toBe(500);
    expect(body.error.code).toBe("INTERNAL_ERROR");
    expect(body.error.message).toBe("Internal server error.");
  });
});
