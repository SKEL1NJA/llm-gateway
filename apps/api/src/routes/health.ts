import type { FastifyPluginAsync } from "fastify";

export interface ReadinessChecks {
  checkDatabase: () => Promise<void>;
  checkRedis: () => Promise<void>;
}

interface HealthRouteOptions {
  readiness?: ReadinessChecks;
}

export const healthRoutes: FastifyPluginAsync<HealthRouteOptions> = async (
  app,
  opts,
) => {
  app.get("/health/live", async () => {
    return { status: "ok" };
  });

  if (opts.readiness) {
    const { checkDatabase, checkRedis } = opts.readiness;

    app.get("/health/ready", async (_request, reply) => {
      let database: "up" | "down" = "up";
      let redis: "up" | "down" = "up";

      try {
        await checkDatabase();
      } catch {
        database = "down";
      }

      try {
        await checkRedis();
      } catch {
        redis = "down";
      }

      const ready = database === "up" && redis === "up";
      const statusCode = ready ? 200 : 503;

      return reply.code(statusCode).send({
        status: ready ? "ok" : "degraded",
        services: { database, redis },
      });
    });
  }
};
