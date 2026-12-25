import { buildApp } from "./app.js";
import { loadEnv } from "./config/env.js";

async function start() {
  const env = loadEnv();
  const app = await buildApp({
    logLevel: env.LOG_LEVEL,
    prettyLogs: env.NODE_ENV === "development",
  });

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, "shutting down server");
    await app.close();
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
