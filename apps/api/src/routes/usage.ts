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
  statusCode: number;
  cacheHit: boolean;
  fallbackUsed: boolean;
  totalTokens: number;
  costUsd: string;
  latencyMs: number;
  createdAt: Date;
}

export interface UsageDeps {
  getSessionUserId: (sessionToken: string | undefined) => Promise<string | null>;
  isProjectOwner: (userId: string, projectId: string) => Promise<boolean>;
  getSummary: (filter: {
    projectId: string;
    from: Date;
    to: Date;
    apiKeyId?: string;
  }) => Promise<UsageSummary>;
  getLogs: (filter: {
    projectId: string;
    limit: number;
    cursor?: string;
  }) => Promise<{ data: UsageLogEntry[]; nextCursor: string | null }>;
}

const summaryQuerySchema = z.object({
  projectId: z.string().min(1),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  apiKeyId: z.string().min(1).optional(),
});

const logsQuerySchema = z.object({
  projectId: z.string().min(1),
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
  ): Promise<void> {
    const userId = await deps.getSessionUserId(sessionToken);
    if (!userId) {
      throw new AppError(401, "UNAUTHORIZED", "Authentication required.");
    }
    const owns = await deps.isProjectOwner(userId, projectId);
    if (!owns) {
      throw new AppError(403, "FORBIDDEN", "Access to this project is denied.");
    }
  }

  app.get("/v1/usage/summary", async (request) => {
    const query = summaryQuerySchema.parse(request.query);
    await authorize(request.cookies[SESSION_COOKIE], query.projectId);

    const to = query.to ? new Date(query.to) : new Date();
    const from = query.from
      ? new Date(query.from)
      : new Date(to.getTime() - 7 * 24 * 60 * 60 * 1000);

    const summary = await deps.getSummary({
      projectId: query.projectId,
      from,
      to,
      apiKeyId: query.apiKeyId,
    });

    return { data: summary };
  });

  app.get("/v1/usage/logs", async (request) => {
    const query = logsQuerySchema.parse(request.query);
    await authorize(request.cookies[SESSION_COOKIE], query.projectId);

    return deps.getLogs({
      projectId: query.projectId,
      limit: query.limit,
      cursor: query.cursor,
    });
  });
};
