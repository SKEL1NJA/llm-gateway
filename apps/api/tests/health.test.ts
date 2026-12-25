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
});
