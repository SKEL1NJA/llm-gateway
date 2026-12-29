import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { generateApiKey } from "../lib/api-key.js";
import { AppError } from "../lib/errors.js";
import { SESSION_COOKIE } from "../lib/session-cookie.js";

export interface ProjectRecord {
  id: string;
  ownerId: string;
  name: string;
  createdAt: Date;
}

export interface ApiKeyRecord {
  id: string;
  projectId: string;
  name: string;
  keyPrefix: string;
  rateLimitRpm: number;
  monthlyBudgetUsd: string | null;
  lastUsedAt?: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
}

export interface RoutingRuleRecord {
  id: string;
  projectId: string;
  requestedModel: string;
  targetModelId: string;
  targetModelSlug: string;
  priority: number;
}

export interface CatalogModelRecord {
  id: string;
  slug: string;
  provider: string;
  inputCostPer1m: string;
  outputCostPer1m: string;
}

export interface ManagementDeps {
  getSessionUserId: (sessionToken: string | undefined) => Promise<string | null>;
  listProjects: (ownerId: string) => Promise<ProjectRecord[]>;
  createProject: (ownerId: string, name: string) => Promise<ProjectRecord>;
  findProject: (projectId: string) => Promise<ProjectRecord | null>;
  updateProject?: (projectId: string, name: string) => Promise<ProjectRecord>;
  archiveProject: (projectId: string) => Promise<void>;
  listApiKeys: (projectId: string) => Promise<ApiKeyRecord[]>;
  createApiKey: (input: {
    projectId: string;
    name: string;
    keyPrefix: string;
    keyHash: string;
    rateLimitRpm: number;
    monthlyBudgetUsd: string | null;
  }) => Promise<ApiKeyRecord>;
  revokeApiKey: (projectId: string, keyId: string) => Promise<boolean>;
  listRoutingRules?: (projectId: string) => Promise<RoutingRuleRecord[]>;
  replaceRoutingRules?: (
    projectId: string,
    requestedModel: string,
    targetModelSlugs: string[],
  ) => Promise<RoutingRuleRecord[]>;
  deleteRoutingRules?: (projectId: string, requestedModel: string) => Promise<boolean>;
  listCatalogModels?: () => Promise<CatalogModelRecord[]>;
}

const createProjectSchema = z.object({
  name: z.string().trim().min(1).max(120),
});

const updateProjectSchema = z.object({
  name: z.string().trim().min(1).max(120),
});

const createKeySchema = z.object({
  name: z.string().trim().min(1).max(120),
  rateLimitRpm: z.number().int().min(1).max(10_000).optional().default(60),
  monthlyBudgetUsd: z.string().regex(/^\d+(\.\d{1,6})?$/).nullable().optional(),
});

const putRoutingSchema = z.object({
  requestedModel: z.string().trim().min(1).max(120),
  targetModels: z
    .array(z.string().trim().min(1).max(120))
    .min(1)
    .refine((items) => new Set(items).size === items.length, {
      message: "Fallback target models must be unique.",
    }),
});

const deleteRoutingQuerySchema = z.object({
  requestedModel: z.string().trim().min(1).max(120),
});

export const managementRoutes: FastifyPluginAsync<{
  deps: ManagementDeps;
}> = async (app, { deps }) => {
  async function requireUser(sessionToken: string | undefined): Promise<string> {
    const userId = await deps.getSessionUserId(sessionToken);
    if (!userId) {
      throw new AppError(401, "UNAUTHORIZED", "Authentication required.");
    }
    return userId;
  }

  async function requireOwnedProject(
    userId: string,
    projectId: string,
  ): Promise<ProjectRecord> {
    const project = await deps.findProject(projectId);
    if (!project) {
      throw new AppError(404, "NOT_FOUND", "Project not found.");
    }
    if (project.ownerId !== userId) {
      throw new AppError(403, "FORBIDDEN", "Access to this project is denied.");
    }
    return project;
  }

  app.get("/v1/catalog/models", async (request) => {
    await requireUser(request.cookies[SESSION_COOKIE]);
    const data = deps.listCatalogModels ? await deps.listCatalogModels() : [];
    return { data };
  });

  app.get("/v1/projects", async (request) => {
    const userId = await requireUser(request.cookies[SESSION_COOKIE]);
    const data = await deps.listProjects(userId);
    return { data };
  });

  app.post("/v1/projects", async (request, reply) => {
    const userId = await requireUser(request.cookies[SESSION_COOKIE]);
    const body = createProjectSchema.parse(request.body);
    const project = await deps.createProject(userId, body.name);
    return reply.code(201).send({ data: project });
  });

  app.get<{ Params: { projectId: string } }>(
    "/v1/projects/:projectId",
    async (request) => {
      const userId = await requireUser(request.cookies[SESSION_COOKIE]);
      const project = await requireOwnedProject(userId, request.params.projectId);
      return { data: project };
    },
  );

  app.patch<{ Params: { projectId: string } }>(
    "/v1/projects/:projectId",
    async (request) => {
      const userId = await requireUser(request.cookies[SESSION_COOKIE]);
      const existing = await requireOwnedProject(userId, request.params.projectId);
      const body = updateProjectSchema.parse(request.body);
      const project = deps.updateProject
        ? await deps.updateProject(request.params.projectId, body.name)
        : { ...existing, name: body.name };
      return { data: project };
    },
  );

  app.delete<{ Params: { projectId: string } }>(
    "/v1/projects/:projectId",
    async (request, reply) => {
      const userId = await requireUser(request.cookies[SESSION_COOKIE]);
      await requireOwnedProject(userId, request.params.projectId);
      await deps.archiveProject(request.params.projectId);
      return reply.code(204).send();
    },
  );

  app.get<{ Params: { projectId: string } }>(
    "/v1/projects/:projectId/keys",
    async (request) => {
      const userId = await requireUser(request.cookies[SESSION_COOKIE]);
      await requireOwnedProject(userId, request.params.projectId);
      const data = await deps.listApiKeys(request.params.projectId);
      return { data };
    },
  );

  app.post<{ Params: { projectId: string } }>(
    "/v1/projects/:projectId/keys",
    async (request, reply) => {
      const userId = await requireUser(request.cookies[SESSION_COOKIE]);
      await requireOwnedProject(userId, request.params.projectId);
      const body = createKeySchema.parse(request.body);
      const generated = generateApiKey();

      const record = await deps.createApiKey({
        projectId: request.params.projectId,
        name: body.name,
        keyPrefix: generated.keyPrefix,
        keyHash: generated.keyHash,
        rateLimitRpm: body.rateLimitRpm,
        monthlyBudgetUsd: body.monthlyBudgetUsd ?? null,
      });

      return reply.code(201).send({
        data: {
          ...record,
          key: generated.rawKey,
        },
      });
    },
  );

  app.delete<{ Params: { projectId: string; keyId: string } }>(
    "/v1/projects/:projectId/keys/:keyId",
    async (request, reply) => {
      const userId = await requireUser(request.cookies[SESSION_COOKIE]);
      await requireOwnedProject(userId, request.params.projectId);
      const revoked = await deps.revokeApiKey(
        request.params.projectId,
        request.params.keyId,
      );
      if (!revoked) {
        throw new AppError(404, "NOT_FOUND", "API key not found.");
      }
      return reply.code(204).send();
    },
  );

  app.get<{ Params: { projectId: string } }>(
    "/v1/projects/:projectId/routing",
    async (request) => {
      const userId = await requireUser(request.cookies[SESSION_COOKIE]);
      await requireOwnedProject(userId, request.params.projectId);
      const data = deps.listRoutingRules
        ? await deps.listRoutingRules(request.params.projectId)
        : [];
      return { data };
    },
  );

  app.put<{ Params: { projectId: string } }>(
    "/v1/projects/:projectId/routing",
    async (request) => {
      const userId = await requireUser(request.cookies[SESSION_COOKIE]);
      await requireOwnedProject(userId, request.params.projectId);
      const body = putRoutingSchema.parse(request.body);
      const data = deps.replaceRoutingRules
        ? await deps.replaceRoutingRules(
            request.params.projectId,
            body.requestedModel,
            body.targetModels,
          )
        : [];
      return { data };
    },
  );

  app.delete<{ Params: { projectId: string } }>(
    "/v1/projects/:projectId/routing",
    async (request, reply) => {
      const userId = await requireUser(request.cookies[SESSION_COOKIE]);
      await requireOwnedProject(userId, request.params.projectId);
      const query = deleteRoutingQuerySchema.parse(request.query);
      const deleted = deps.deleteRoutingRules
        ? await deps.deleteRoutingRules(request.params.projectId, query.requestedModel)
        : false;
      if (!deleted) {
        throw new AppError(404, "NOT_FOUND", "Routing rule not found.");
      }
      return reply.code(204).send();
    },
  );
};
