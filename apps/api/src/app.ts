import { randomUUID } from "node:crypto";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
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
  trustProxy?: boolean;
  readiness?: ReadinessChecks;
  secureCookies?: boolean;
  allowPublicRegistration?: boolean;
  corsOrigin?: string;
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
    trustProxy: options.trustProxy ?? false,
    genReqId: (req) => {
      const header = req.headers["x-request-id"];
      if (typeof header === "string" && header.length > 0 && header.length <= 64) {
        return header;
      }
      return `req_${randomUUID()}`;
    },
  });

  registerErrorHandling(app);
  if (options.corsOrigin) {
    await app.register(cors, {
      origin: options.corsOrigin,
      credentials: true,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
      allowedHeaders: ["Content-Type", "X-CSRF-Token", "X-Request-Id"],
      exposedHeaders: ["X-Request-Id"],
      maxAge: 600,
    });
  }
  await app.register(cookie);
  registerCsrfProtection(app);
  await app.register(healthRoutes, { readiness: options.readiness });

  if (options.auth) {
    await app.register(authRoutes, {
      deps: options.auth,
      secureCookies: options.secureCookies ?? false,
      allowPublicRegistration: options.allowPublicRegistration ?? true,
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
