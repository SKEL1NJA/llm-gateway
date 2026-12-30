import { z } from "zod";

const optionalApiKey = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  z.string().min(1).optional(),
);

function booleanFlag(defaultValue: boolean) {
  return z.preprocess((value) => {
    if (value === undefined || value === "") {
      return defaultValue;
    }
    if (value === true || value === "true") {
      return true;
    }
    if (value === false || value === "false") {
      return false;
    }
    return value;
  }, z.boolean());
}

const envSchema = z
  .object({
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    LOG_LEVEL: z
      .enum(["fatal", "error", "warn", "info", "debug", "trace"])
      .default("info"),
    DATABASE_URL: z.string().url(),
    REDIS_URL: z.string().url(),
    CORS_ORIGIN: z.string().url(),
    ALLOW_PUBLIC_REGISTRATION: booleanFlag(true),
    TRUST_PROXY: booleanFlag(false),
    GROQ_API_KEY: optionalApiKey,
    OPENROUTER_API_KEY: optionalApiKey,
    GEMINI_API_KEY: optionalApiKey,
    ENABLE_MOCK_PROVIDER: booleanFlag(false),
    MOCK_PROVIDER_LATENCY_MS: z.coerce
      .number()
      .int()
      .min(0)
      .max(10_000)
      .default(0),
  })
  .superRefine((data, ctx) => {
    if (data.NODE_ENV === "production" && data.ENABLE_MOCK_PROVIDER) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["ENABLE_MOCK_PROVIDER"],
        message: "Mock provider cannot be enabled when NODE_ENV is production.",
      });
    }
  });

export type Env = z.infer<typeof envSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);

  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join(", ");
    throw new Error(`Invalid environment configuration: ${issues}`);
  }

  return parsed.data;
}
