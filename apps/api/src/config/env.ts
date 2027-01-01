import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z
    .enum(["development", "production", "test"])
    .default("development"),
  PORT: z.string().default("4000").transform(Number),
  DATABASE_URL: z.string().url("DATABASE_URL must be a valid PostgreSQL connection string"),
  REDIS_URL: z.string().url("REDIS_URL must be a valid Redis connection string").optional(),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  ADMIN_EMAIL: z.string().email("ADMIN_EMAIL must be a valid email address"),
  ADMIN_PASSWORD: z
    .string()
    .min(12, "ADMIN_PASSWORD must be at least 12 characters"),
  JWT_SECRET: z
    .string()
    .min(32, "JWT_SECRET must be at least 32 characters"),
  MASTER_KEY: z.string().refine(
    (val) => {
      try {
        const decoded = Buffer.from(val, "base64");
        return decoded.length === 32;
      } catch {
        return false;
      }
    },
    { message: "MASTER_KEY must be base64 and decode to exactly 32 bytes" },
  ),
  COOKIE_SECURE: z.string().default("true").transform((val) => val === "true"),
  JWT_EXPIRES_IN: z.string().default("12h"),
  LLM_PROVIDER: z
    .enum(["openai", "openrouter", "groq", "ollama", "anthropic", "gemini", "mock"])
    .default("mock"),
  LLM_MODEL: z.string().default("mock-model"),
  LLM_API_KEY: z.string().optional(),
  LLM_BASE_URL: z.string().url("LLM_BASE_URL must be a valid URL").optional(),
  LLM_JSON_MODE: z.enum(["auto", "json_schema", "json_object"]).default("auto"),
  LLM_TIMEOUT_MS: z.string().default("30000").transform(Number),
  LLM_MAX_RETRIES: z.string().default("3").transform(Number),
  LLM_MAX_CONCURRENCY: z.string().default("2").transform(Number),
});

type Env = z.infer<typeof envSchema>;

let _env: Env | null = null;

export class EnvError extends Error {}

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  if (_env) return _env;

  const result = envSchema.safeParse(source);
  if (!result.success) {
    const missing = Object.keys(result.error.flatten().fieldErrors);
    throw new EnvError(
      `Missing or invalid environment variables: ${missing.join(", ")}`
    );
  }
  _env = result.data;
  return _env;
}

export function env(): Env {
  if (!_env) {
    return loadEnv();
  }
  return _env;
}

export function _resetEnvForTest(): void {
  _env = null;
}

export type { Env };
