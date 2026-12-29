import { Prisma, type PrismaClient } from "@prisma/client";
import type {
  UsageInterval,
  UsageLogEntry,
  UsageSummary,
  UsageTimeseriesPoint,
} from "../routes/usage.js";

export function createUsageRepository(prisma: PrismaClient) {
  return {
    async isProjectOwner(userId: string, projectId: string): Promise<boolean> {
      const project = await prisma.project.findFirst({
        where: { id: projectId, ownerId: userId, archivedAt: null },
        select: { id: true },
      });
      return project !== null;
    },

    async isApiKeyInProject(
      projectId: string,
      apiKeyId: string,
    ): Promise<boolean> {
      const key = await prisma.apiKey.findFirst({
        where: { id: apiKeyId, projectId },
        select: { id: true },
      });
      return key !== null;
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
        prisma.requestLog.count({
          where: { ...where, statusCode: { gte: 400, not: 499 } },
        }),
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

    async getTimeseries(filter: {
      projectId: string;
      from: Date;
      to: Date;
      interval: UsageInterval;
      apiKeyId?: string;
    }): Promise<UsageTimeseriesPoint[]> {
      const keyFilter = filter.apiKeyId
        ? Prisma.sql`AND r.api_key_id = ${filter.apiKeyId}::uuid`
        : Prisma.empty;

      const rows = await prisma.$queryRaw<
        {
          bucket: Date;
          requests: number;
          total_tokens: bigint;
          cost_usd: string;
          errors: number;
          cache_hits: number;
        }[]
      >`
        SELECT
          b.bucket AT TIME ZONE 'UTC' AS bucket,
          COUNT(r.id)::int AS requests,
          COALESCE(SUM(r.total_tokens), 0)::bigint AS total_tokens,
          COALESCE(SUM(r.cost_usd), 0)::text AS cost_usd,
          (COUNT(r.id) FILTER (WHERE r.status_code >= 400 AND r.status_code <> 499))::int AS errors,
          (COUNT(r.id) FILTER (WHERE r.cache_hit))::int AS cache_hits
        FROM generate_series(
          date_trunc(${filter.interval}, ${filter.from}::timestamptz AT TIME ZONE 'UTC'),
          date_trunc(${filter.interval}, ${filter.to}::timestamptz AT TIME ZONE 'UTC'),
          ('1 ' || ${filter.interval})::interval
        ) AS b(bucket)
        LEFT JOIN request_logs r
          ON r.project_id = ${filter.projectId}::uuid
          AND r.created_at >= ${filter.from}
          AND r.created_at <= ${filter.to}
          AND date_trunc(${filter.interval}, r.created_at AT TIME ZONE 'UTC') = b.bucket
          ${keyFilter}
        GROUP BY b.bucket
        ORDER BY b.bucket
      `;

      return rows.map((row) => ({
        bucket: row.bucket,
        requests: row.requests,
        totalTokens: Number(row.total_tokens),
        costUsd: Number(row.cost_usd).toFixed(6),
        errors: row.errors,
        cacheHits: row.cache_hits,
      }));
    },

    async getLogs(filter: {
      projectId: string;
      from: Date;
      to: Date;
      apiKeyId?: string;
      limit: number;
      cursor?: string;
    }): Promise<{ data: UsageLogEntry[]; nextCursor: string | null }> {
      const rows = await prisma.requestLog.findMany({
        where: {
          projectId: filter.projectId,
          createdAt: { gte: filter.from, lte: filter.to },
          ...(filter.apiKeyId ? { apiKeyId: filter.apiKeyId } : {}),
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: filter.limit + 1,
        ...(filter.cursor ? { cursor: { id: filter.cursor }, skip: 1 } : {}),
        select: {
          id: true,
          requestId: true,
          apiKeyId: true,
          requestedModel: true,
          servedModel: { select: { slug: true } },
          statusCode: true,
          isStream: true,
          cacheHit: true,
          fallbackUsed: true,
          totalTokens: true,
          costUsd: true,
          usageEstimated: true,
          latencyMs: true,
          errorCode: true,
          createdAt: true,
        },
      });

      const hasMore = rows.length > filter.limit;
      const items = hasMore ? rows.slice(0, filter.limit) : rows;

      return {
        data: items.map(({ servedModel, ...item }) => ({
          ...item,
          servedModelSlug: servedModel?.slug ?? null,
          costUsd: item.costUsd.toString(),
        })),
        nextCursor: hasMore ? items[items.length - 1]!.id : null,
      };
    },
  };
}
