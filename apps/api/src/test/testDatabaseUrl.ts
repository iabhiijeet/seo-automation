export const DEFAULT_TEST_DATABASE_URL =
  "postgresql://siteseo:siteseo@localhost:5434/siteseo_test";

/**
 * Resolve the test database URL and refuse to run against anything whose
 * database name does not end in "_test".
 */
export function resolveTestDatabaseUrl(
  env: NodeJS.ProcessEnv = process.env
): string {
  const raw = env.TEST_DATABASE_URL || env.DATABASE_URL || DEFAULT_TEST_DATABASE_URL;

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(
      "Invalid test database URL: set TEST_DATABASE_URL or DATABASE_URL to a valid PostgreSQL URL"
    );
  }

  const dbName = decodeURIComponent(parsed.pathname.replace(/^\/+/, ""));
  if (!dbName || !dbName.endsWith("_test")) {
    throw new Error(
      `Refusing to run tests against database "${dbName || "(none)"}": test database name must end with "_test"`
    );
  }

  return raw;
}
