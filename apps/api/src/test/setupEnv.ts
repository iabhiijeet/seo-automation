import { resolveTestDatabaseUrl } from "./testDatabaseUrl";

// Single source of truth for test environment values.
// DATABASE_URL is forced to the dedicated *_test database.
const TEST_ENV: Record<string, string> = {
  NODE_ENV: "test",
  PORT: "0",
  ADMIN_EMAIL: "admin@test.com",
  ADMIN_PASSWORD: "LongEnoughPass1!",
  JWT_SECRET: "test-jwt-secret-must-be-at-least-32-chars-long",
  MASTER_KEY: Buffer.alloc(32, 0x2a).toString("base64"),
  COOKIE_SECURE: "false",
  JWT_EXPIRES_IN: "12h",
  LOG_LEVEL: "silent",
  LLM_PROVIDER: "mock",
  LLM_MODEL: "mock-model",
  LLM_TIMEOUT_MS: "30000",
  LLM_MAX_RETRIES: "3",
  LLM_MAX_CONCURRENCY: "2",
  // Queue tests use Redis logical DB 15 and a unique prefix per run. Never use
  // development queue data.
  REDIS_URL: process.env.TEST_REDIS_URL ?? "redis://127.0.0.1:6379/15",
  QUEUE_PREFIX: `ssa-test:${process.pid}:${Date.now()}`,
  WORKER_CONCURRENCY: "2",
};

process.env.DATABASE_URL = resolveTestDatabaseUrl();
delete process.env.LLM_API_KEY;
delete process.env.LLM_BASE_URL;

for (const [key, value] of Object.entries(TEST_ENV)) {
  process.env[key] = value;
}
