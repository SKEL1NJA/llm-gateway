if (process.env.NODE_ENV === "production") {
  console.error(
    "Refusing to start load-test server when NODE_ENV is production.",
  );
  process.exit(1);
}

process.env.NODE_ENV = "test";
process.env.ENABLE_MOCK_PROVIDER = "true";
process.env.LOG_LEVEL = process.env.LOADTEST_LOG_LEVEL ?? "warn";

const port = process.env.PORT ?? "3000";
console.log(
  `[loadtest] Starting gateway on http://127.0.0.1:${port} (NODE_ENV=test, ENABLE_MOCK_PROVIDER=true, LOG_LEVEL=${process.env.LOG_LEVEL})`,
);

await import("../dist/server.js");
