import { defineConfig } from "vitest/config";
import { DEFAULT_TEST_DATABASE_URL } from "./src/test/testDatabaseUrl";

function isTestDatabaseUrl(value: string | undefined): value is string {
  if (!value) return false;
  try {
    const dbName = decodeURIComponent(new URL(value).pathname.replace(/^\/+/, ""));
    return dbName.endsWith("_test");
  } catch {
    return false;
  }
}

// Vitest/Vite loads apps/api/.env, where DATABASE_URL points at the development
// database. Never let that override the dedicated test database. An explicit
// TEST_DATABASE_URL is still honoured (and validated in globalSetup), and a
// DATABASE_URL that already names a *_test database is also accepted.
const testDatabaseUrl =
  process.env.TEST_DATABASE_URL ??
  (isTestDatabaseUrl(process.env.DATABASE_URL) ? process.env.DATABASE_URL : DEFAULT_TEST_DATABASE_URL);

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    globalSetup: ["src/test/globalSetup.ts"],
    setupFiles: ["src/test/setupEnv.ts", "src/test/setupCleanup.ts"],
    env: {
      DATABASE_URL: testDatabaseUrl,
      TEST_DATABASE_URL: testDatabaseUrl,
    },
    // All DB/Redis-backed files are serialized on one shared *_test database
    // and Redis logical DB 15; never run them in parallel.
    fileParallelism: false,
    sequence: { concurrent: false },
    maxWorkers: 1,
    pool: "forks",
    poolOptions: {
      forks: {
        singleFork: true,
      },
    },
  },
});
