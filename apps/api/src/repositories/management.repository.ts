import type { PrismaClient } from "@prisma/client";
import { AppError } from "../lib/errors.js";
import type {
  ApiKeyRecord,
  CatalogModelRecord,
  ProjectRecord,
  RoutingRuleRecord,
} from "../routes/management.js";

export function createManagementRepository(prisma: PrismaClient) {
  return {
    async findUserByEmail(email: string) {
      return prisma.user.findUnique({
        where: { email },
        select: { id: true, email: true, passwordHash: true },
      });
    },

    async findUserById(id: string) {
      return prisma.user.findUnique({
        where: { id },
        select: { id: true, email: true },
      });
    },

    async createUser(email: string, passwordHash: string) {
      return prisma.user.create({
        data: { email, passwordHash },
        select: { id: true, email: true },
      });
    },

    async listProjects(ownerId: string): Promise<ProjectRecord[]> {
      return prisma.project.findMany({
        where: { ownerId, archivedAt: null },
        orderBy: { createdAt: "desc" },
        select: { id: true, ownerId: true, name: true, createdAt: true },
      });
    },

    async createProject(ownerId: string, name: string): Promise<ProjectRecord> {
      return prisma.project.create({
        data: { ownerId, name },
        select: { id: true, ownerId: true, name: true, createdAt: true },
      });
    },

    async findProject(projectId: string): Promise<ProjectRecord | null> {
      const record = await prisma.project.findUnique({
        where: { id: projectId },
        select: {
          id: true,
          ownerId: true,
          name: true,
          createdAt: true,
          archivedAt: true,
        },
      });
      if (!record || record.archivedAt !== null) {
        return null;
      }
      return {
        id: record.id,
        ownerId: record.ownerId,
        name: record.name,
        createdAt: record.createdAt,
      };
    },

    async updateProject(projectId: string, name: string): Promise<ProjectRecord> {
      return prisma.project.update({
        where: { id: projectId },
        data: { name },
        select: { id: true, ownerId: true, name: true, createdAt: true },
      });
    },

    async archiveProject(projectId: string): Promise<void> {
      const now = new Date();
      await prisma.$transaction([
        prisma.project.update({
          where: { id: projectId },
          data: { archivedAt: now },
        }),
        prisma.apiKey.updateMany({
          where: { projectId, revokedAt: null },
          data: { revokedAt: now },
        }),
      ]);
    },

    async listApiKeys(projectId: string): Promise<ApiKeyRecord[]> {
      const rows = await prisma.apiKey.findMany({
        where: { projectId },
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          projectId: true,
          name: true,
          keyPrefix: true,
          rateLimitRpm: true,
          monthlyBudgetUsd: true,
          lastUsedAt: true,
          revokedAt: true,
          createdAt: true,
        },
      });
      return rows.map((row) => ({
        ...row,
        monthlyBudgetUsd: row.monthlyBudgetUsd?.toString() ?? null,
      }));
    },

    async createApiKey(input: {
      projectId: string;
      name: string;
      keyPrefix: string;
      keyHash: string;
      rateLimitRpm: number;
      monthlyBudgetUsd: string | null;
    }): Promise<ApiKeyRecord> {
      const row = await prisma.apiKey.create({
        data: {
          projectId: input.projectId,
          name: input.name,
          keyPrefix: input.keyPrefix,
          keyHash: input.keyHash,
          rateLimitRpm: input.rateLimitRpm,
          monthlyBudgetUsd: input.monthlyBudgetUsd,
        },
        select: {
          id: true,
          projectId: true,
          name: true,
          keyPrefix: true,
          rateLimitRpm: true,
          monthlyBudgetUsd: true,
          lastUsedAt: true,
          revokedAt: true,
          createdAt: true,
        },
      });
      return {
        ...row,
        monthlyBudgetUsd: row.monthlyBudgetUsd?.toString() ?? null,
      };
    },

    async revokeApiKey(projectId: string, keyId: string): Promise<boolean> {
      const updated = await prisma.apiKey.updateMany({
        where: { id: keyId, projectId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      return updated.count > 0;
    },

    async listRoutingRules(projectId: string): Promise<RoutingRuleRecord[]> {
      const rules = await prisma.routingRule.findMany({
        where: { projectId },
        orderBy: [{ requestedModel: "asc" }, { priority: "asc" }],
        include: { targetModel: { select: { slug: true } } },
      });

      return rules.map((r) => ({
        id: r.id,
        projectId: r.projectId,
        requestedModel: r.requestedModel,
        targetModelId: r.targetModelId,
        targetModelSlug: r.targetModel.slug,
        priority: r.priority,
      }));
    },

    async replaceRoutingRules(
      projectId: string,
      requestedModel: string,
      targetModelSlugs: string[],
    ): Promise<RoutingRuleRecord[]> {
      const models = await prisma.model.findMany({
        where: { slug: { in: targetModelSlugs }, isEnabled: true },
      });
      const bySlug = new Map(models.map((m) => [m.slug, m]));

      for (const slug of targetModelSlugs) {
        if (!bySlug.has(slug)) {
          throw new AppError(
            400,
            "VALIDATION_ERROR",
            `Unknown or disabled target model: ${slug}`,
          );
        }
      }

      await prisma.$transaction(async (tx) => {
        await tx.routingRule.deleteMany({
          where: { projectId, requestedModel },
        });
        await tx.routingRule.createMany({
          data: targetModelSlugs.map((slug, index) => ({
            projectId,
            requestedModel,
            targetModelId: bySlug.get(slug)!.id,
            priority: index + 1,
          })),
        });
      });

      return this.listRoutingRules(projectId);
    },

    async deleteRoutingRules(
      projectId: string,
      requestedModel: string,
    ): Promise<boolean> {
      const deleted = await prisma.routingRule.deleteMany({
        where: { projectId, requestedModel },
      });
      return deleted.count > 0;
    },

    async listCatalogModels(): Promise<CatalogModelRecord[]> {
      const rows = await prisma.model.findMany({
        where: { isEnabled: true },
        orderBy: [{ provider: "asc" }, { slug: "asc" }],
        select: {
          id: true,
          slug: true,
          provider: true,
          inputCostPer1m: true,
          outputCostPer1m: true,
        },
      });
      return rows.map((row) => ({
        ...row,
        inputCostPer1m: row.inputCostPer1m.toString(),
        outputCostPer1m: row.outputCostPer1m.toString(),
      }));
    },
  };
}
