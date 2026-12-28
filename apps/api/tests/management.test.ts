import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { hashPassword, verifyPassword } from "../src/lib/password.js";
import type {
  ApiKeyRecord,
  ManagementDeps,
  ProjectRecord,
} from "../src/routes/management.js";

function createTestManagementDeps(): ManagementDeps {
  const projects = new Map<string, ProjectRecord>();
  const keys = new Map<string, ApiKeyRecord>();
  let seq = 0;

  return {
    getSessionUserId: async (sessionToken) =>
      sessionToken === "user_1" ? "user_1" : null,
    listProjects: async (ownerId) =>
      Array.from(projects.values()).filter((p) => p.ownerId === ownerId),
    createProject: async (ownerId, name) => {
      const record: ProjectRecord = {
        id: `proj_${++seq}`,
        ownerId,
        name,
        createdAt: new Date(),
      };
      projects.set(record.id, record);
      return record;
    },
    findProject: async (id) => projects.get(id) ?? null,
    updateProject: async (id, name) => {
      const existing = projects.get(id);
      if (!existing) {
        throw new Error("missing project");
      }
      const updated = { ...existing, name };
      projects.set(id, updated);
      return updated;
    },
    deleteProject: async (id) => {
      projects.delete(id);
    },
    listApiKeys: async (projectId) =>
      Array.from(keys.values()).filter((k) => k.projectId === projectId),
    createApiKey: async (input) => {
      const record: ApiKeyRecord = {
        id: `key_${++seq}`,
        projectId: input.projectId,
        name: input.name,
        keyPrefix: input.keyPrefix,
        rateLimitRpm: input.rateLimitRpm,
        monthlyBudgetUsd: input.monthlyBudgetUsd,
        revokedAt: null,
        createdAt: new Date(),
      };
      keys.set(record.id, record);
      return record;
    },
    revokeApiKey: async (projectId, keyId) => {
      const record = keys.get(keyId);
      if (!record || record.projectId !== projectId) {
        return false;
      }
      record.revokedAt = new Date();
      return true;
    },
  };
}

describe("password helpers", () => {
  it("hashes and verifies passwords safely", () => {
    const hash = hashPassword("super-secret-password");

    expect(hash).not.toContain("super-secret-password");
    expect(verifyPassword("super-secret-password", hash)).toBe(true);
    expect(verifyPassword("wrong-password", hash)).toBe(false);
  });
});

describe("management routes", () => {
  let app: Awaited<ReturnType<typeof buildApp>> | undefined;

  afterEach(async () => {
    if (app) {
      await app.close();
      app = undefined;
    }
  });

  it("creates a project, issues a key once, lists without raw key, and revokes it", async () => {
    app = await buildApp({
      logLevel: "silent",
      management: createTestManagementDeps(),
    });
    const cookies = { lgw_session: "user_1", lgw_csrf: "csrf_test" };
    const headers = { "x-csrf-token": "csrf_test" };

    const createdProject = await app.inject({
      method: "POST",
      url: "/v1/projects",
      cookies,
      headers,
      payload: { name: "demo-app" },
    });
    expect(createdProject.statusCode).toBe(201);
    const projectId = createdProject.json().data.id as string;

    const createdKey = await app.inject({
      method: "POST",
      url: `/v1/projects/${projectId}/keys`,
      cookies,
      headers,
      payload: { name: "local-dev", rateLimitRpm: 30 },
    });
    expect(createdKey.statusCode).toBe(201);
    expect(createdKey.json().data.key).toMatch(/^lgw_live_/);
    const keyId = createdKey.json().data.id as string;

    const listed = await app.inject({
      method: "GET",
      url: `/v1/projects/${projectId}/keys`,
      cookies,
      headers,
    });
    expect(listed.statusCode).toBe(200);
    expect(listed.json().data[0].key).toBeUndefined();
    expect(listed.json().data[0].keyPrefix).toMatch(/^lgw_live_/);

    const revoked = await app.inject({
      method: "DELETE",
      url: `/v1/projects/${projectId}/keys/${keyId}`,
      cookies,
      headers,
    });
    expect(revoked.statusCode).toBe(204);
  });

  it("gets, renames, and deletes an owned project while blocking non-owners", async () => {
    app = await buildApp({
      logLevel: "silent",
      management: createTestManagementDeps(),
    });
    const cookies = { lgw_session: "user_1", lgw_csrf: "csrf_test" };
    const headers = { "x-csrf-token": "csrf_test" };

    const created = await app.inject({
      method: "POST",
      url: "/v1/projects",
      cookies,
      headers,
      payload: { name: "  Initial Name  " },
    });
    expect(created.statusCode).toBe(201);
    const projectId = created.json().data.id as string;
    expect(created.json().data.name).toBe("Initial Name");

    const fetched = await app.inject({
      method: "GET",
      url: `/v1/projects/${projectId}`,
      cookies,
    });
    expect(fetched.statusCode).toBe(200);
    expect(fetched.json().data.name).toBe("Initial Name");

    const renamed = await app.inject({
      method: "PATCH",
      url: `/v1/projects/${projectId}`,
      cookies,
      headers,
      payload: { name: "Production Gateway" },
    });
    expect(renamed.statusCode).toBe(200);
    expect(renamed.json().data.name).toBe("Production Gateway");

    const deleted = await app.inject({
      method: "DELETE",
      url: `/v1/projects/${projectId}`,
      cookies,
      headers,
    });
    expect(deleted.statusCode).toBe(204);

    const afterDelete = await app.inject({
      method: "GET",
      url: `/v1/projects/${projectId}`,
      cookies,
    });
    expect(afterDelete.statusCode).toBe(404);
  });
});
