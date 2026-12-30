import { buildApp } from "./app.js";
import { loadEnv } from "./config/env.js";
import { prisma } from "./lib/prisma.js";
import { createRedisClient } from "./lib/redis.js";
import { createRedisSessionStore } from "./lib/session-store.js";
import { createProviderRegistry } from "./providers/registry.js";
import {
  createUsageLogQueue,
  createUsageLogWorker,
} from "./queues/usage-log.queue.js";
import { createGatewayRepository } from "./repositories/gateway.repository.js";
import { createManagementRepository } from "./repositories/management.repository.js";
import { saveRequestLog } from "./repositories/request-log.repository.js";
import { createUsageRepository } from "./repositories/usage.repository.js";

async function start() {
  const env = loadEnv();
  const redis = createRedisClient(env.REDIS_URL);

  const bullConnection = { url: env.REDIS_URL };
  const usageLogQueue = createUsageLogQueue(bullConnection);
  const usageLogWorker = createUsageLogWorker(bullConnection, (job) =>
    saveRequestLog(prisma, job),
  );

  const providers = createProviderRegistry(env);
  const gatewayRepo = createGatewayRepository(prisma);
  const managementRepo = createManagementRepository(prisma);
  const usageRepo = createUsageRepository(prisma);

  const sessionStore = createRedisSessionStore(redis);
  const rateLimitStore = {
    async increment(key: string, ttlSeconds: number) {
      const count = await redis.incr(key);
      if (count === 1) {
        await redis.expire(key, ttlSeconds);
      }
      return count;
    },
  };
  const getSessionUserId = async (sessionToken: string | undefined) =>
    sessionStore.resolve(sessionToken);

  const app = await buildApp({
    logLevel: env.LOG_LEVEL,
    prettyLogs: env.NODE_ENV === "development",
    trustProxy: env.TRUST_PROXY,
    secureCookies: env.NODE_ENV === "production",
    allowPublicRegistration: env.ALLOW_PUBLIC_REGISTRATION,
    corsOrigin: env.CORS_ORIGIN,
    readiness: {
      checkDatabase: async () => {
        await prisma.$queryRaw`SELECT 1`;
      },
      checkRedis: async () => {
        await redis.ping();
      },
    },
    auth: {
      sessionStore,
      rateLimitStore,
      findUserByEmail: managementRepo.findUserByEmail,
      findUserById: managementRepo.findUserById,
      createUser: managementRepo.createUser,
    },
    gateway: {
      ...gatewayRepo,
      providers,
      rateLimitStore,
      cacheStore: {
        async get(key) {
          return redis.get(key);
        },
        async set(key, value, ttlSeconds) {
          await redis.set(key, value, "EX", ttlSeconds);
        },
      },
      enqueueUsageLog: async (job) => {
        await usageLogQueue.add("log", job);
      },
      saveUsageLogFallback: async (job) => {
        await saveRequestLog(prisma, job);
      },
    },
    management: {
      getSessionUserId,
      listProjects: managementRepo.listProjects,
      createProject: managementRepo.createProject,
      findProject: managementRepo.findProject,
      updateProject: managementRepo.updateProject,
      archiveProject: managementRepo.archiveProject,
      listApiKeys: managementRepo.listApiKeys,
      createApiKey: managementRepo.createApiKey,
      revokeApiKey: managementRepo.revokeApiKey,
      listRoutingRules: managementRepo.listRoutingRules.bind(managementRepo),
      replaceRoutingRules: managementRepo.replaceRoutingRules.bind(managementRepo),
      deleteRoutingRules: managementRepo.deleteRoutingRules,
      listCatalogModels: managementRepo.listCatalogModels,
    },
    usage: {
      getSessionUserId,
      isProjectOwner: usageRepo.isProjectOwner,
      isApiKeyInProject: usageRepo.isApiKeyInProject,
      getSummary: usageRepo.getSummary,
      getLogs: usageRepo.getLogs,
      getTimeseries: usageRepo.getTimeseries,
    },
  });

  usageLogQueue.on("error", (err) => {
    app.log.error({ err }, "usage log queue error");
  });
  usageLogWorker.on("failed", (job, err) => {
    app.log.error(
      { err, jobId: job?.id, requestId: job?.data.requestId },
      "usage log worker job failed",
    );
  });
  usageLogWorker.on("error", (err) => {
    app.log.error({ err }, "usage log worker error");
  });

  app.log.info(
    { activeProviders: Array.from(providers.keys()) },
    "provider registry initialized",
  );

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, "shutting down server");
    await app.close();
    await usageLogWorker.close();
    await usageLogQueue.close();
    await prisma.$disconnect();
    redis.disconnect();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  await app.listen({ port: env.PORT, host: "0.0.0.0" });
}

start().catch((err) => {
  console.error(err);
  process.exit(1);
});
