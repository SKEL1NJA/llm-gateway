import type { FastifyBaseLogger, FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { hashApiKey } from "../lib/api-key.js";
import { AppError } from "../lib/errors.js";
import type {
  ChatCompletionResponse,
  LlmProvider,
} from "../providers/types.js";
import type { UsageLogJob } from "../queues/usage-log.queue.js";
import { enforceMonthlyBudget } from "../services/budget.service.js";
import {
  buildCacheKey,
  getCachedResponse,
  setCachedResponse,
  type CacheStore,
} from "../services/cache.service.js";
import { calculateCostUsd } from "../services/cost.service.js";
import { runWithFallback } from "../services/fallback.service.js";
import {
  checkRateLimit,
  type RateLimitStore,
} from "../services/rate-limit.service.js";
import {
  createSseUsageTracker,
  estimateStreamUsage,
  pipeStreamWithBackpressure,
} from "../services/stream-usage.service.js";

export interface AuthenticatedApiKey {
  id: string;
  projectId: string;
  rateLimitRpm: number;
  monthlyBudgetUsd?: string | null;
  revokedAt: Date | null;
  projectArchivedAt?: Date | null;
}

export interface GatewayModel {
  id: string;
  slug: string;
  provider: string;
  inputCostPer1m: string;
  outputCostPer1m: string;
}

export interface GatewayDeps {
  findApiKeyByHash: (keyHash: string) => Promise<AuthenticatedApiKey | null>;
  getApiKeyMonthlySpendUsd?: (
    apiKeyId: string,
    monthStart: Date,
  ) => Promise<string>;
  listEnabledModels: () => Promise<GatewayModel[]>;
  resolveRoutingTargets: (
    projectId: string,
    requestedModel: string,
  ) => Promise<GatewayModel[]>;
  providers: Map<string, LlmProvider>;
  rateLimitStore: RateLimitStore;
  cacheStore: CacheStore;
  enqueueUsageLog: (job: UsageLogJob) => Promise<void>;
  saveUsageLogFallback?: (job: UsageLogJob) => Promise<void>;
}

const chatCompletionBodySchema = z.object({
  model: z.string().min(1),
  messages: z
    .array(
      z.object({
        role: z.enum(["system", "user", "assistant"]),
        content: z.string(),
      }),
    )
    .min(1),
  temperature: z.number().min(0).max(2).optional(),
  max_tokens: z.number().int().positive().optional(),
  stream: z.boolean().optional().default(false),
});

function extractBearerToken(header: string | undefined): string {
  if (!header || !header.startsWith("Bearer ")) {
    throw new AppError(401, "UNAUTHORIZED", "Missing or invalid API key.");
  }
  const token = header.slice("Bearer ".length).trim();
  if (!token) {
    throw new AppError(401, "UNAUTHORIZED", "Missing or invalid API key.");
  }
  return token;
}

export const gatewayRoutes: FastifyPluginAsync<{ deps: GatewayDeps }> = async (
  app,
  { deps },
) => {
  function dispatchUsageLog(log: FastifyBaseLogger, job: UsageLogJob): void {
    void Promise.resolve()
      .then(() => deps.enqueueUsageLog(job))
      .catch(async (enqueueErr: unknown) => {
        log.error(
          {
            err: enqueueErr,
            requestId: job.requestId,
            projectId: job.projectId,
          },
          "failed to enqueue usage log; attempting direct database fallback",
        );

        if (!deps.saveUsageLogFallback) {
          return;
        }

        try {
          await deps.saveUsageLogFallback(job);
        } catch (fallbackErr: unknown) {
          log.error(
            { err: fallbackErr, usageLog: job },
            "direct usage log fallback write failed",
          );
        }
      });
  }

  async function authenticate(authHeader: string | undefined) {
    const rawKey = extractBearerToken(authHeader);
    const keyHash = hashApiKey(rawKey);
    const apiKey = await deps.findApiKeyByHash(keyHash);

    if (
      !apiKey ||
      apiKey.revokedAt !== null ||
      (apiKey.projectArchivedAt !== undefined &&
        apiKey.projectArchivedAt !== null)
    ) {
      throw new AppError(401, "UNAUTHORIZED", "Invalid or revoked API key.");
    }

    return apiKey;
  }

  app.get("/v1/models", async (request) => {
    await authenticate(request.headers.authorization);
    const models = await deps.listEnabledModels();

    return {
      data: models.map((model) => ({
        id: model.slug,
        provider: model.provider,
        inputCostPer1m: model.inputCostPer1m,
        outputCostPer1m: model.outputCostPer1m,
      })),
    };
  });

  app.post("/v1/chat/completions", async (request, reply) => {
    const startedAt = Date.now();
    const apiKey = await authenticate(request.headers.authorization);

    const rate = await checkRateLimit(
      deps.rateLimitStore,
      apiKey.id,
      apiKey.rateLimitRpm,
    );
    reply.header("X-RateLimit-Limit", String(rate.limit));
    reply.header("X-RateLimit-Remaining", String(rate.remaining));
    reply.header("X-RateLimit-Reset", String(rate.resetAt));

    if (!rate.allowed) {
      request.log.warn(
        {
          requestId: request.id,
          projectId: apiKey.projectId,
          apiKeyId: apiKey.id,
          limit: rate.limit,
        },
        "rate limit exceeded",
      );
      throw new AppError(
        429,
        "RATE_LIMIT_EXCEEDED",
        `Rate limit of ${rate.limit} requests per minute exceeded.`,
      );
    }

    try {
      await enforceMonthlyBudget({
        apiKeyId: apiKey.id,
        monthlyBudgetUsd: apiKey.monthlyBudgetUsd,
        getMonthlySpendUsd: deps.getApiKeyMonthlySpendUsd,
      });
    } catch (err) {
      if (err instanceof AppError && err.code === "BUDGET_EXCEEDED") {
        request.log.warn(
          {
            requestId: request.id,
            projectId: apiKey.projectId,
            apiKeyId: apiKey.id,
            monthlyBudgetUsd: apiKey.monthlyBudgetUsd,
          },
          "monthly budget exceeded",
        );
      }
      throw err;
    }

    const body = chatCompletionBodySchema.parse(request.body);
    const cacheKey = buildCacheKey({
      projectId: apiKey.projectId,
      ...body,
    });

    if (!body.stream) {
      const cached = await getCachedResponse<ChatCompletionResponse>(
        deps.cacheStore,
        cacheKey,
      );

      if (cached) {
        reply.header("X-Cache", "HIT");
        reply.header("X-Served-Model", cached.model);

        dispatchUsageLog(request.log, {
          requestId: request.id,
          projectId: apiKey.projectId,
          apiKeyId: apiKey.id,
          requestedModel: body.model,
          servedModelId: null,
          statusCode: 200,
          isStream: false,
          cacheHit: true,
          fallbackUsed: false,
          promptTokens: cached.usage.prompt_tokens,
          completionTokens: cached.usage.completion_tokens,
          totalTokens: cached.usage.total_tokens,
          costUsd: "0.000000",
          usageEstimated: false,
          latencyMs: Date.now() - startedAt,
          errorCode: null,
        });

        return reply.code(200).send(cached);
      }
    }

    reply.header("X-Cache", "MISS");

    const targets = await deps.resolveRoutingTargets(
      apiKey.projectId,
      body.model,
    );
    const availableTargets = targets.filter((t) =>
      deps.providers.has(t.provider),
    );

    if (body.stream) {
      const upstreamAbort = new AbortController();
      let clientDisconnected = false;
      let streamCompleted = false;
      let activeReader: ReadableStreamDefaultReader<Uint8Array> | null = null;

      const onClientClose = () => {
        if (!streamCompleted && !reply.raw.writableFinished) {
          clientDisconnected = true;
          upstreamAbort.abort();
          if (activeReader) {
            void activeReader.cancel("Client disconnected").catch(() => {});
          }
        }
      };
      reply.raw.on("close", onClientClose);

      let streamOutcome;
      try {
        streamOutcome = await runWithFallback(
          availableTargets,
          async (target) => {
            const provider = deps.providers.get(target.provider);
            if (!provider || !provider.chatCompletionStream) {
              throw new Error(
                `Provider ${target.provider} does not support streaming.`,
              );
            }
            return provider.chatCompletionStream(
              {
                model: target.slug,
                messages: body.messages,
                temperature: body.temperature,
                max_tokens: body.max_tokens,
                stream: true,
              },
              upstreamAbort.signal,
            );
          },
          (failure) => {
            request.log.warn(
              { model: failure.model, reason: failure.reason },
              "upstream stream target failed; trying fallback",
            );
          },
        );
      } catch (err) {
        reply.raw.off("close", onClientClose);
        const statusCode = err instanceof AppError ? err.statusCode : 502;
        const errorCode =
          err instanceof AppError ? err.code : "UPSTREAM_PROVIDER_ERROR";
        dispatchUsageLog(request.log, {
          requestId: request.id,
          projectId: apiKey.projectId,
          apiKeyId: apiKey.id,
          requestedModel: body.model,
          servedModelId: null,
          statusCode,
          isStream: true,
          cacheHit: false,
          fallbackUsed: availableTargets.length > 1,
          promptTokens: 0,
          completionTokens: 0,
          totalTokens: 0,
          costUsd: "0.000000",
          usageEstimated: false,
          latencyMs: Date.now() - startedAt,
          errorCode,
        });
        throw err;
      }

      reply.hijack();
      reply.raw.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
        "X-Request-Id": request.id,
        "X-RateLimit-Limit": String(rate.limit),
        "X-RateLimit-Remaining": String(rate.remaining),
        "X-RateLimit-Reset": String(rate.resetAt),
        "X-Cache": "MISS",
        "X-Served-Model": streamOutcome.target.slug,
      });

      const tracker = createSseUsageTracker();
      activeReader = streamOutcome.result.getReader();
      let streamError: unknown = null;
      let logged = false;

      try {
        await pipeStreamWithBackpressure({
          reader: activeReader,
          target: reply.raw,
          tracker,
          isDisconnected: () => clientDisconnected,
        });
        if (!clientDisconnected) {
          streamCompleted = true;
        }
      } catch (err) {
        if (!clientDisconnected) {
          streamError = err;
          request.log.error({ err }, "upstream stream failed");
        }
      } finally {
        reply.raw.off("close", onClientClose);
        tracker.flush();

        if (clientDisconnected) {
          await activeReader.cancel("Client disconnected").catch(() => {});
        }
        activeReader.releaseLock();

        if (!reply.raw.destroyed && !reply.raw.writableEnded) {
          reply.raw.end();
        }

        if (!logged) {
          logged = true;
          const statusCode = clientDisconnected
            ? 499
            : streamError !== null
              ? 502
              : 200;
          const errorCode = clientDisconnected
            ? "CLIENT_DISCONNECTED"
            : streamError !== null
              ? "UPSTREAM_STREAM_ERROR"
              : null;

          const reportedUsage = tracker.getReportedUsage();
          const usage =
            reportedUsage ??
            estimateStreamUsage(body.messages, tracker.getCompletionText());
          const usageEstimated = reportedUsage === null;
          const costUsd = calculateCostUsd({
            promptTokens: usage.promptTokens,
            completionTokens: usage.completionTokens,
            inputCostPer1m: streamOutcome.target.inputCostPer1m,
            outputCostPer1m: streamOutcome.target.outputCostPer1m,
          });

          dispatchUsageLog(request.log, {
            requestId: request.id,
            projectId: apiKey.projectId,
            apiKeyId: apiKey.id,
            requestedModel: body.model,
            servedModelId: streamOutcome.target.id,
            statusCode,
            isStream: true,
            cacheHit: false,
            fallbackUsed: streamOutcome.fallbackUsed,
            promptTokens: usage.promptTokens,
            completionTokens: usage.completionTokens,
            totalTokens: usage.totalTokens,
            costUsd,
            usageEstimated,
            latencyMs: Date.now() - startedAt,
            errorCode,
          });
        }
      }

      return;
    }

    const outcome = await runWithFallback(
      availableTargets,
      async (target) => {
        const provider = deps.providers.get(target.provider);
        if (!provider) {
          throw new Error(`Provider ${target.provider} is not configured.`);
        }
        return provider.chatCompletion({
          model: target.slug,
          messages: body.messages,
          temperature: body.temperature,
          max_tokens: body.max_tokens,
          stream: false,
        });
      },
      (failure) => {
        request.log.warn(
          { model: failure.model, reason: failure.reason },
          "upstream target failed; trying fallback",
        );
      },
    );

    const response = outcome.result;
    const costUsd = calculateCostUsd({
      promptTokens: response.usage.prompt_tokens,
      completionTokens: response.usage.completion_tokens,
      inputCostPer1m: outcome.target.inputCostPer1m,
      outputCostPer1m: outcome.target.outputCostPer1m,
    });

    await setCachedResponse(deps.cacheStore, cacheKey, response);

    reply.header("X-Served-Model", outcome.target.slug);

    dispatchUsageLog(request.log, {
      requestId: request.id,
      projectId: apiKey.projectId,
      apiKeyId: apiKey.id,
      requestedModel: body.model,
      servedModelId: outcome.target.id,
      statusCode: 200,
      isStream: false,
      cacheHit: false,
      fallbackUsed: outcome.fallbackUsed,
      promptTokens: response.usage.prompt_tokens,
      completionTokens: response.usage.completion_tokens,
      totalTokens: response.usage.total_tokens,
      costUsd,
      usageEstimated: false,
      latencyMs: Date.now() - startedAt,
      errorCode: null,
    });

    return reply.code(200).send(response);
  });
};
