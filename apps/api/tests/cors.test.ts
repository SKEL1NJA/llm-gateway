import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";

const ORIGIN = "http://localhost:5173";

describe("CORS", () => {
  let app: Awaited<ReturnType<typeof buildApp>> | undefined;

  afterEach(async () => {
    if (app) {
      await app.close();
      app = undefined;
    }
  });

  it("allows the configured origin with credentials on preflight", async () => {
    app = await buildApp({ logLevel: "silent", corsOrigin: ORIGIN });

    const response = await app.inject({
      method: "OPTIONS",
      url: "/v1/projects",
      headers: {
        origin: ORIGIN,
        "access-control-request-method": "POST",
        "access-control-request-headers": "content-type,x-csrf-token",
      },
    });

    expect(response.statusCode).toBe(204);
    expect(response.headers["access-control-allow-origin"]).toBe(ORIGIN);
    expect(response.headers["access-control-allow-credentials"]).toBe("true");
    expect(String(response.headers["access-control-allow-headers"])).toContain(
      "X-CSRF-Token",
    );
  });

  it("does not echo an unknown origin", async () => {
    app = await buildApp({ logLevel: "silent", corsOrigin: ORIGIN });

    const response = await app.inject({
      method: "GET",
      url: "/health/live",
      headers: { origin: "https://evil.example" },
    });

    expect(response.headers["access-control-allow-origin"]).not.toBe(
      "https://evil.example",
    );
  });

  it("exposes X-Request-Id to the browser", async () => {
    app = await buildApp({ logLevel: "silent", corsOrigin: ORIGIN });

    const response = await app.inject({
      method: "GET",
      url: "/health/live",
      headers: { origin: ORIGIN },
    });

    expect(response.headers["access-control-allow-origin"]).toBe(ORIGIN);
    expect(response.headers["access-control-expose-headers"]).toBe("X-Request-Id");
  });
});
