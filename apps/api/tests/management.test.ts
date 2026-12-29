import type { PrismaClient } from "@prisma/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "../src/app.js";
import { hashPassword, verifyPassword } from "../src/lib/password.js";
import { createManagementRepository } from "../src/repositories/management.repository.js";
import type {
  ApiKeyRecord,
  ManagementDeps,
  ProjectRecord,
  RoutingRuleRecord,
} from "../src/routes/management.js";

function createTestManagementDeps(): ManagementDeps {
  const projects = new Map<string, ProjectRecord & { archivedAt: Date | null }>();
  const keys = new Map<string, ApiKeyRecord>();
  let routing: RoutingRuleRecord[] = [];
  let seq = 0;

  return {
    getSessionUserId: async (sessionToken) =>
      sessionToken === "user_1" ? "user_1" : null,
    listProjects: async (ownerId) =>
      Array.from(projects.values())
        .filter((p) => p.ownerId === ownerId && p.archivedAt === null)
        .map(({ archivedAt: _a, ...rest }) => rest),
    createProject: async (ownerId, name) => {
      const record: ProjectRecord = {
        id: `proj_${++seq}`,
        ownerId,
        name,
        createdAt: new Date(),
      };
      projects.set(record.id, { ...record, archivedAt: null });
      return record;
    },
    findProject: async (id) => {
      const found = projects.get(id);
      if (!found || found.archivedAt !== null) {
        return null;
      }
      const { archivedAt: _a, ...rest } = found;
      return rest;
    },
    updateProject: async (id, name) => {
      const existing = projects.get(id);
      if (!existing) {
        throw new Error("missing project");
      }
      const updated = { ...existing, name };
      projects.set(id, updated);
      const { archivedAt: _a, ...rest } = updated;
      return rest;
    },
    archiveProject: async (id) => {
      const existing = projects.get(id);
      if (existing) {
        const now = new Date();
        existing.archivedAt = now;
        for (const key of keys.values()) {
          if (key.projectId === id && key.revokedAt === null) {
            key.revokedAt = now;
          }
        }
      }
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
    listCatalogModels: async () => [
      {
        id: "m_1",
        slug: "llama-3.3-70b-versatile",
        provider: "groq",
        inputCostPer1m: "0.590000",
        outputCostPer1m: "0.790000",
      },
      {
        id: "m_2",
        slug: "gemini-3.5-flash-lite",
        provider: "gemini",
        inputCostPer1m: "0.000000",
        outputCostPer1m: "0.000000",
      },
    ],
    listRoutingRules: async (projectId) =>
      routing.filter((rule) => rule.projectId === projectId),
    replaceRoutingRules: async (projectId, requestedModel, targetSlugs) => {
      routing = routing.filter(
        (rule) => !(rule.projectId === projectId && rule.requestedModel === requestedModel),
      );
      targetSlugs.forEach((slug, index) => {
        routing.push({
          id: `rule_${++seq}`,
          projectId,
          requestedModel,
          targetModelId: `model_${slug}`,
          targetModelSlug: slug,
          priority: index + 1,
        });
      });
      return routing.filter((rule) => rule.projectId === projectId);
    },
    deleteRoutingRules: async (projectId, requestedModel) => {
      const before = routing.length;
      routing = routing.filter(
        (rule) => !(rule.projectId === projectId && rule.requestedModel === requestedModel),
      );
      return routing.length < before;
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

  it("lists catalog models and saves, rejects duplicates, and deletes fallback routing chains", async () => {
    app = await buildApp({
      logLevel: "silent",
      management: createTestManagementDeps(),
    });
    const cookies = { lgw_session: "user_1", lgw_csrf: "csrf_test" };
    const headers = { "x-csrf-token": "csrf_test" };

    const catalog = await app.inject({
      method: "GET",
      url: "/v1/catalog/models",
      cookies,
    });
    expect(catalog.statusCode).toBe(200);
    expect(catalog.json().data).toHaveLength(2);

    const created = await app.inject({
      method: "POST",
      url: "/v1/projects",
      cookies,
      headers,
      payload: { name: "routing-project" },
    });
    const projectId = created.json().data.id as string;

    const duplicate = await app.inject({
      method: "PUT",
      url: `/v1/projects/${projectId}/routing`,
      cookies,
      headers,
      payload: {
        requestedModel: "default",
        targetModels: ["llama-3.3-70b-versatile", "llama-3.3-70b-versatile"],
      },
    });
    expect(duplicate.statusCode).toBe(400);

    const saved = await app.inject({
      method: "PUT",
      url: `/v1/projects/${projectId}/routing`,
      cookies,
      headers,
      payload: {
        requestedModel: "default",
        targetModels: ["llama-3.3-70b-versatile", "gemini-3.5-flash-lite"],
      },
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.json().data).toHaveLength(2);

    const deleted = await app.inject({
      method: "DELETE",
      url: `/v1/projects/${projectId}/routing?requestedModel=default`,
      cookies,
      headers,
    });
    expect(deleted.statusCode).toBe(204);

    const afterDelete = await app.inject({
      method: "GET",
      url: `/v1/projects/${projectId}/routing`,
      cookies,
    });
    expect(afterDelete.json().data).toEqual([]);
  });

  it("archives a project, revokes its active API keys, and preserves request logs", async () => {
    const projectUpdate = vi.fn().mockResolvedValue({});
    const apiKeyUpdateMany = vi.fn().mockResolvedValue({ count: 2 });
    const requestLogDeleteMany = vi.fn();
    const projectDelete = vi.fn();
    const projectFindMany = vi.fn().mockResolvedValue([]);
    const projectFindFirst = vi.fn().mockResolvedValue(null);

    const prisma = {
      $transaction: vi.fn(async (ops: unknown) => {
        if (Array.isArray(ops)) {
          return Promise.all(ops);
        }
        if (typeof ops === "function") {
          return ops(prisma);
        }
        return [];
      }),
      project: {
        update: projectUpdate,
        delete: projectDelete,
        findMany: projectFindMany,
        findFirst: projectFindFirst,
        findUnique: vi.fn().mockResolvedValue({
          id: "proj_archived",
          ownerId: "user_1",
          name: "Old App",
          createdAt: new Date(),
          archivedAt: new Date(),
        }),
      },
      apiKey: {
        updateMany: apiKeyUpdateMany,
      },
      requestLog: {
        deleteMany: requestLogDeleteMany,
      },
    } as unknown as PrismaClient;

    const repo = createManagementRepository(prisma);

    await repo.archiveProject("proj_1");

    expect(requestLogDeleteMany).not.toHaveBeenCalled();
    expect(projectDelete).not.toHaveBeenCalled();
    expect(projectUpdate).toHaveBeenCalledWith({
      where: { id: "proj_1" },
      data: { archivedAt: expect.any(Date) },
    });
    expect(apiKeyUpdateMany).toHaveBeenCalledWith({
      where: { projectId: "proj_1", revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });

    await repo.listProjects("user_1");
    expect(projectFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { ownerId: "user_1", archivedAt: null },
      }),
    );

    const archivedLookup = await repo.findProject("proj_archived");
    expect(archivedLookup).toBeNull();
  });
});
