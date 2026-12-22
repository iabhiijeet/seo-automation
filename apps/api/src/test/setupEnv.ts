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
  // Queue tests use Redis logical DB 15 and a unique "test:" prefix per run.
  // Never use development queue data.
  REDIS_URL: process.env.TEST_REDIS_URL ?? "redis://127.0.0.1:6379/15",
  QUEUE_PREFIX: `test:ssa:${process.pid}:${Date.now()}`,
  WORKER_CONCURRENCY: "2",
};

process.env.DATABASE_URL = resolveTestDatabaseUrl();
delete process.env.LLM_API_KEY;
delete process.env.LLM_BASE_URL;

for (const [key, value] of Object.entries(TEST_ENV)) {
  process.env[key] = value;
}

// Guard: queue tests must never run against the development Redis database.
// Refuse unless REDIS_URL points at logical DB 15 (reserved for tests) or
// QUEUE_PREFIX starts with "test:".
const TEST_REDIS_DB = 15;

function assertTestRedis(): void {
  const url = process.env.REDIS_URL ?? "";
  const prefix = process.env.QUEUE_PREFIX ?? "";
  let dbIndex = 0;
  try {
    const seg = new URL(url).pathname.replace(/^\/+/, "");
    if (seg !== "") dbIndex = Number(seg) || 0;
  } catch {
    // unparseable URL => treat as default DB 0 (unsafe)
  }
  const isTestDb = dbIndex === TEST_REDIS_DB;
  const isTestPrefix = prefix.startsWith("test:");
  if (!isTestDb && !isTestPrefix) {
    throw new Error(
      `Refusing to run tests: REDIS_URL "${url}" is not the reserved test logical DB ${TEST_REDIS_DB} and QUEUE_PREFIX "${prefix}" does not start with "test:". Set TEST_REDIS_URL to redis://127.0.0.1:6379/${TEST_REDIS_DB} or use a "test:" prefixed QUEUE_PREFIX.`
    );
  }
}

assertTestRedis();
