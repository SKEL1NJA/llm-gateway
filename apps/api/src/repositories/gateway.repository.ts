import type { PrismaClient } from "@prisma/client";
import type { AuthenticatedApiKey, GatewayModel } from "../routes/gateway.js";

function toGatewayModel(model: {
  id: string;
  slug: string;
  provider: string;
  inputCostPer1m: { toString(): string };
  outputCostPer1m: { toString(): string };
}): GatewayModel {
  return {
    id: model.id,
    slug: model.slug,
    provider: model.provider,
    inputCostPer1m: model.inputCostPer1m.toString(),
    outputCostPer1m: model.outputCostPer1m.toString(),
  };
}

export function createGatewayRepository(prisma: PrismaClient) {
  return {
    async findApiKeyByHash(keyHash: string): Promise<AuthenticatedApiKey | null> {
      const record = await prisma.apiKey.findUnique({
        where: { keyHash },
        select: {
          id: true,
          projectId: true,
          rateLimitRpm: true,
          monthlyBudgetUsd: true,
          revokedAt: true,
          project: { select: { archivedAt: true } },
        },
      });
      if (!record) {
        return null;
      }
      return {
        id: record.id,
        projectId: record.projectId,
        rateLimitRpm: record.rateLimitRpm,
        monthlyBudgetUsd: record.monthlyBudgetUsd?.toString() ?? null,
        revokedAt: record.revokedAt,
        projectArchivedAt: record.project.archivedAt,
      };
    },

    async getApiKeyMonthlySpendUsd(
      apiKeyId: string,
      monthStart: Date,
    ): Promise<string> {
      const agg = await prisma.requestLog.aggregate({
        where: {
          apiKeyId,
          createdAt: { gte: monthStart },
        },
        _sum: { costUsd: true },
      });
      return (agg._sum.costUsd ?? 0).toString();
    },

    async listEnabledModels(): Promise<GatewayModel[]> {
      const models = await prisma.model.findMany({
        where: { isEnabled: true },
        orderBy: { slug: "asc" },
      });
      return models.map(toGatewayModel);
    },

    async resolveRoutingTargets(
      projectId: string,
      requestedModel: string,
    ): Promise<GatewayModel[]> {
      const rules = await prisma.routingRule.findMany({
        where: { projectId, requestedModel },
        orderBy: { priority: "asc" },
        include: { targetModel: true },
      });

      if (rules.length > 0) {
        return rules
          .filter((rule) => rule.targetModel.isEnabled)
          .map((rule) => toGatewayModel(rule.targetModel));
      }

      const direct = await prisma.model.findFirst({
        where: { slug: requestedModel, isEnabled: true },
      });

      return direct ? [toGatewayModel(direct)] : [];
    },
  };
}
