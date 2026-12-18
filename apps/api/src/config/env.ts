import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z
    .enum(["development", "production", "test"])
    .default("development"),
  PORT: z.string().default("4000").transform(Number),
  DATABASE_URL: z.string().url("DATABASE_URL must be a valid PostgreSQL connection string"),
  REDIS_URL: z.string().url("REDIS_URL must be a valid Redis connection string").optional(),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
});

type Env = z.infer<typeof envSchema>;

let _env: Env | null = null;

export class EnvError extends Error {}

export function loadEnv(): Env {
  if (_env) return _env;

  const result = envSchema.safeParse(process.env);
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

// Test-only reset
export function _resetEnvForTest(): void {
  _env = null;
}

export type { Env };
