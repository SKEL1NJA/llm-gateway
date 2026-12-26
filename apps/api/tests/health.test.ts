import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";

describe("health routes", () => {
  let app: Awaited<ReturnType<typeof buildApp>> | undefined;

  afterEach(async () => {
    if (app) {
      await app.close();
      app = undefined;
    }
  });

  it("GET /health/live returns ok", async () => {
    app = await buildApp({ logLevel: "silent" });

    const response = await app.inject({
      method: "GET",
      url: "/health/live",
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: "ok" });
  });

  it("GET /health/ready returns 200 when database and redis are up", async () => {
    app = await buildApp({
      logLevel: "silent",
      readiness: {
        checkDatabase: async () => {},
        checkRedis: async () => {},
      },
    });

    const response = await app.inject({
      method: "GET",
      url: "/health/ready",
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      status: "ok",
      services: { database: "up", redis: "up" },
    });
  });

  it("GET /health/ready returns 503 when a dependency is down", async () => {
    app = await buildApp({
      logLevel: "silent",
      readiness: {
        checkDatabase: async () => {},
        checkRedis: async () => {
          throw new Error("redis down");
        },
      },
    });

    const response = await app.inject({
      method: "GET",
      url: "/health/ready",
    });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({
      status: "degraded",
      services: { database: "up", redis: "down" },
    });
  });
});
