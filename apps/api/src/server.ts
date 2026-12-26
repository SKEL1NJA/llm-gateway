import { buildApp } from "./app.js";
import { loadEnv } from "./config/env.js";
import { prisma } from "./lib/prisma.js";
import { createRedisClient } from "./lib/redis.js";

async function start() {
  const env = loadEnv();
  const redis = createRedisClient(env.REDIS_URL);

  const app = await buildApp({
    logLevel: env.LOG_LEVEL,
    prettyLogs: env.NODE_ENV === "development",
    readiness: {
      checkDatabase: async () => {
        await prisma.$queryRaw`SELECT 1`;
      },
      checkRedis: async () => {
        await redis.ping();
      },
    },
  });

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, "shutting down server");
    await app.close();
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
