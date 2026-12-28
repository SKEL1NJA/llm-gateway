import { randomUUID } from "node:crypto";
import cookie from "@fastify/cookie";
import Fastify from "fastify";
import { registerCsrfProtection } from "./plugins/csrf.js";
import { registerErrorHandling } from "./plugins/error-handler.js";
import { authRoutes, type AuthDeps } from "./routes/auth.js";
import { gatewayRoutes, type GatewayDeps } from "./routes/gateway.js";
import { healthRoutes, type ReadinessChecks } from "./routes/health.js";
import {
  managementRoutes,
  type ManagementDeps,
} from "./routes/management.js";
import { usageRoutes, type UsageDeps } from "./routes/usage.js";

export interface BuildAppOptions {
  logLevel?: string;
  prettyLogs?: boolean;
  readiness?: ReadinessChecks;
  secureCookies?: boolean;
  auth?: AuthDeps;
  gateway?: GatewayDeps;
  management?: ManagementDeps;
  usage?: UsageDeps;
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
  await app.register(cookie);
  registerCsrfProtection(app);
  await app.register(healthRoutes, { readiness: options.readiness });

  if (options.auth) {
    await app.register(authRoutes, {
      deps: options.auth,
      secureCookies: options.secureCookies ?? false,
    });
  }

  if (options.gateway) {
    await app.register(gatewayRoutes, { deps: options.gateway });
  }

  if (options.management) {
    await app.register(managementRoutes, { deps: options.management });
  }

  if (options.usage) {
    await app.register(usageRoutes, { deps: options.usage });
  }

  return app;
}
