import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import { registerErrorHandling } from "./plugins/error-handler.js";
import { gatewayRoutes, type GatewayDeps } from "./routes/gateway.js";
import { healthRoutes, type ReadinessChecks } from "./routes/health.js";
import {
  managementRoutes,
  type ManagementDeps,
} from "./routes/management.js";

export interface BuildAppOptions {
  logLevel?: string;
  prettyLogs?: boolean;
  readiness?: ReadinessChecks;
  gateway?: GatewayDeps;
  management?: ManagementDeps;
}

export async function buildApp(options: BuildAppOptions = {}) {
  const logger = options.prettyLogs
    ? {
        level: options.logLevel ?? "info",
        transport: {
          target: "pino-pretty",
          options: { translateTime: "SYS:standard", ignore: "pid,hostname" },
        },
      }
    : {
        level: options.logLevel ?? "info",
      };

  const app = Fastify({
    logger,
    genReqId: (req) => {
      const header = req.headers["x-request-id"];
      if (typeof header === "string" && header.length > 0 && header.length <= 64) {
        return header;
      }
      return `req_${randomUUID()}`;
    },
  });

  registerErrorHandling(app);
  await app.register(healthRoutes, { readiness: options.readiness });

  if (options.gateway) {
    await app.register(gatewayRoutes, { deps: options.gateway });
  }

  if (options.management) {
    await app.register(managementRoutes, { deps: options.management });
  }

  return app;
}
