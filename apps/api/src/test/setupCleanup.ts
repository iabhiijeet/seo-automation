import { afterEach } from "vitest";
import { prisma } from "../lib/db";
import { getRedis, getQueuePrefix } from "../queue/redis";

const TABLES = [
  "batch_items",
  "batches",
  "settings",
  "llm_calls",
  "audit_logs",
  "publishing_logs",
  "generated_content",
  "prompt_templates",
  "content_types",
  "import_runs",
  "snapshots",
  "items",
  "sites",
  "users",
  "workspaces",
];

afterEach(async () => {
  const tableList = TABLES.map((t) => `"${t}"`).join(", ");
  await prisma.$executeRawUnsafe(
    `TRUNCATE TABLE ${tableList} RESTART IDENTITY CASCADE`
  );

  // Clear only this test run's Redis keys (logical DB + unique prefix).
  if (process.env.REDIS_URL) {
    try {
      const redis = getRedis();
      const pattern = `${getQueuePrefix()}*`;
      let cursor = "0";
      const keys: string[] = [];
      do {
        const [next, batch] = await redis.scan(cursor, "MATCH", pattern, "COUNT", 200);
        cursor = next;
        keys.push(...batch);
      } while (cursor !== "0");
      if (keys.length > 0) await redis.del(...keys);
    } catch {
      // Redis cleanup failures must not mask test failures.
    }
  }
});
