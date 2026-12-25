import Fastify from "fastify";
import { healthRoutes } from "./routes/health.js";

export interface BuildAppOptions {
  logLevel?: string;
  prettyLogs?: boolean;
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

  const app = Fastify({ logger });

  await app.register(healthRoutes);

  return app;
}
