import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import type { ManagementDeps } from "../src/routes/management.js";

function createDeps(): ManagementDeps {
  return {
    getSessionUserId: async (token) => (token === "user_1" ? "user_1" : null),
    listProjects: async () => [],
    createProject: async (ownerId, name) => ({
      id: "proj_1",
      ownerId,
      name,
      createdAt: new Date(),
    }),
    findProject: async () => null,
    archiveProject: async () => {},
    listApiKeys: async () => [],
    createApiKey: async () => {
      throw new Error("not used");
    },
    revokeApiKey: async () => false,
  };
}

describe("CSRF protection", () => {
  let app: Awaited<ReturnType<typeof buildApp>> | undefined;

  afterEach(async () => {
    if (app) {
      await app.close();
      app = undefined;
    }
  });

  const post = (cookies: Record<string, string>, headers: Record<string, string> = {}) =>
    app!.inject({
      method: "POST",
      url: "/v1/projects",
      cookies,
      headers,
      payload: { name: "demo" },
    });

  it("rejects a cookie-authenticated write without a CSRF header", async () => {
    app = await buildApp({ logLevel: "silent", management: createDeps() });

    const response = await post({ lgw_session: "user_1", lgw_csrf: "abc" });

    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe("FORBIDDEN");
  });

  it("rejects a mismatched CSRF header", async () => {
    app = await buildApp({ logLevel: "silent", management: createDeps() });

    const response = await post(
      { lgw_session: "user_1", lgw_csrf: "abc" },
      { "x-csrf-token": "xyz" },
    );

    expect(response.statusCode).toBe(403);
  });

  it("accepts a matching CSRF header", async () => {
    app = await buildApp({ logLevel: "silent", management: createDeps() });

    const response = await post(
      { lgw_session: "user_1", lgw_csrf: "abc" },
      { "x-csrf-token": "abc" },
    );

    expect(response.statusCode).toBe(201);
  });

  it("does not require a CSRF token for safe methods", async () => {
    app = await buildApp({ logLevel: "silent", management: createDeps() });

    const response = await app.inject({
      method: "GET",
      url: "/v1/projects",
      cookies: { lgw_session: "user_1" },
    });

    expect(response.statusCode).toBe(200);
  });

  it("does not apply to requests without a session cookie", async () => {
    app = await buildApp({ logLevel: "silent", management: createDeps() });

    const response = await post({});

    expect(response.statusCode).toBe(401);
  });
});
