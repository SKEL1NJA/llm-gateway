import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { AppError } from "../lib/errors.js";
import { SESSION_COOKIE } from "../lib/session-cookie.js";

export interface UsageSummary {
  totalRequests: number;
  totalTokens: number;
  costUsd: string;
  cacheHitRate: number;
  errorRate: number;
  avgLatencyMs: number;
}

export interface UsageLogEntry {
  id: string;
  requestId: string;
  apiKeyId: string;
  requestedModel: string;
  servedModelSlug?: string | null;
  statusCode: number;
  isStream?: boolean;
  cacheHit: boolean;
  fallbackUsed: boolean;
  totalTokens: number;
  costUsd: string;
  usageEstimated?: boolean;
  latencyMs: number;
  errorCode?: string | null;
  createdAt: Date;
}

export interface UsageDeps {
  getSessionUserId: (sessionToken: string | undefined) => Promise<string | null>;
  isProjectOwner: (userId: string, projectId: string) => Promise<boolean>;
  isApiKeyInProject?: (projectId: string, apiKeyId: string) => Promise<boolean>;
  getSummary: (filter: {
    projectId: string;
    from: Date;
    to: Date;
    apiKeyId?: string;
  }) => Promise<UsageSummary>;
  getLogs: (filter: {
    projectId: string;
    from: Date;
    to: Date;
    apiKeyId?: string;
    limit: number;
    cursor?: string;
  }) => Promise<{ data: UsageLogEntry[]; nextCursor: string | null }>;
  getTimeseries: (filter: {
    projectId: string;
    from: Date;
    to: Date;
    interval: UsageInterval;
    apiKeyId?: string;
  }) => Promise<UsageTimeseriesPoint[]>;
}

export type UsageInterval = "hour" | "day";

export interface UsageTimeseriesPoint {
  bucket: Date;
  requests: number;
  totalTokens: number;
  costUsd: string;
  errors: number;
  cacheHits: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_BUCKETS = 1_000;

const summaryQuerySchema = z.object({
  projectId: z.string().min(1),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  apiKeyId: z.string().min(1).optional(),
});

const timeseriesQuerySchema = summaryQuerySchema.extend({
  interval: z.enum(["hour", "day"]).default("day"),
});

function resolveRange(query: { from?: string; to?: string }) {
  const to = query.to ? new Date(query.to) : new Date();
  const from = query.from ? new Date(query.from) : new Date(to.getTime() - 7 * DAY_MS);
  if (from >= to) {
    throw new AppError(400, "VALIDATION_ERROR", "`from` must be before `to`.");
  }
  return { from, to };
}

const logsQuerySchema = summaryQuerySchema.extend({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().min(1).optional(),
});

export const usageRoutes: FastifyPluginAsync<{ deps: UsageDeps }> = async (
  app,
  { deps },
) => {
  async function authorize(
    sessionToken: string | undefined,
    projectId: string,
    apiKeyId?: string,
  ): Promise<void> {
    const userId = await deps.getSessionUserId(sessionToken);
    if (!userId) {
      throw new AppError(401, "UNAUTHORIZED", "Authentication required.");
    }
    const owns = await deps.isProjectOwner(userId, projectId);
    if (!owns) {
      throw new AppError(403, "FORBIDDEN", "Access to this project is denied.");
    }
    if (apiKeyId && deps.isApiKeyInProject) {
      const belongs = await deps.isApiKeyInProject(projectId, apiKeyId);
      if (!belongs) {
        throw new AppError(
          400,
          "VALIDATION_ERROR",
          "API key does not belong to this project.",
        );
      }
    }
  }

  app.get("/v1/usage/summary", async (request) => {
    const query = summaryQuerySchema.parse(request.query);
    await authorize(
      request.cookies[SESSION_COOKIE],
      query.projectId,
      query.apiKeyId,
    );

    const { from, to } = resolveRange(query);

    const summary = await deps.getSummary({
      projectId: query.projectId,
      from,
      to,
      apiKeyId: query.apiKeyId,
    });

    return { data: summary };
  });

  app.get("/v1/usage/timeseries", async (request) => {
    const query = timeseriesQuerySchema.parse(request.query);
    await authorize(
      request.cookies[SESSION_COOKIE],
      query.projectId,
      query.apiKeyId,
    );

    const { from, to } = resolveRange(query);
    const bucketMs = query.interval === "hour" ? DAY_MS / 24 : DAY_MS;
    if ((to.getTime() - from.getTime()) / bucketMs > MAX_BUCKETS) {
      throw new AppError(
        400,
        "VALIDATION_ERROR",
        `Range is too large for interval \`${query.interval}\` (max ${MAX_BUCKETS} buckets).`,
      );
    }

    const data = await deps.getTimeseries({
      projectId: query.projectId,
      from,
      to,
      interval: query.interval,
      apiKeyId: query.apiKeyId,
    });

    return { data, meta: { interval: query.interval, from, to } };
  });

  app.get("/v1/usage/logs", async (request) => {
    const query = logsQuerySchema.parse(request.query);
    await authorize(
      request.cookies[SESSION_COOKIE],
      query.projectId,
      query.apiKeyId,
    );
    const { from, to } = resolveRange(query);

    return deps.getLogs({
      projectId: query.projectId,
      from,
      to,
      apiKeyId: query.apiKeyId,
      limit: query.limit,
      cursor: query.cursor,
    });
  });
};
