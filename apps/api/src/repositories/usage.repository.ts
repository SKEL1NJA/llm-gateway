import type { PrismaClient } from "@prisma/client";
import type { UsageLogEntry, UsageSummary } from "../routes/usage.js";

export function createUsageRepository(prisma: PrismaClient) {
  return {
    async isProjectOwner(userId: string, projectId: string): Promise<boolean> {
      const project = await prisma.project.findFirst({
        where: { id: projectId, ownerId: userId },
        select: { id: true },
      });
      return project !== null;
    },

    async getSummary(filter: {
      projectId: string;
      from: Date;
      to: Date;
      apiKeyId?: string;
    }): Promise<UsageSummary> {
      const where = {
        projectId: filter.projectId,
        createdAt: { gte: filter.from, lte: filter.to },
        ...(filter.apiKeyId ? { apiKeyId: filter.apiKeyId } : {}),
      };

      const [agg, cacheHits, errors] = await Promise.all([
        prisma.requestLog.aggregate({
          where,
          _count: { _all: true },
          _sum: { totalTokens: true, costUsd: true },
          _avg: { latencyMs: true },
        }),
        prisma.requestLog.count({ where: { ...where, cacheHit: true } }),
        prisma.requestLog.count({ where: { ...where, statusCode: { gte: 400 } } }),
      ]);

      const totalRequests = agg._count._all;
      return {
        totalRequests,
        totalTokens: agg._sum.totalTokens ?? 0,
        costUsd: (agg._sum.costUsd ?? 0).toString(),
        cacheHitRate: totalRequests > 0 ? cacheHits / totalRequests : 0,
        errorRate: totalRequests > 0 ? errors / totalRequests : 0,
        avgLatencyMs: Math.round(agg._avg.latencyMs ?? 0),
      };
    },

    async getLogs(filter: {
      projectId: string;
      limit: number;
      cursor?: string;
    }): Promise<{ data: UsageLogEntry[]; nextCursor: string | null }> {
      const rows = await prisma.requestLog.findMany({
        where: { projectId: filter.projectId },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: filter.limit + 1,
        ...(filter.cursor ? { cursor: { id: filter.cursor }, skip: 1 } : {}),
        select: {
          id: true,
          requestId: true,
          apiKeyId: true,
          requestedModel: true,
          statusCode: true,
          cacheHit: true,
          fallbackUsed: true,
          totalTokens: true,
          costUsd: true,
          latencyMs: true,
          createdAt: true,
        },
      });

      const hasMore = rows.length > filter.limit;
      const items = hasMore ? rows.slice(0, filter.limit) : rows;

      return {
        data: items.map((item) => ({
          ...item,
          costUsd: item.costUsd.toString(),
        })),
        nextCursor: hasMore ? items[items.length - 1]!.id : null,
      };
    },
  };
}
