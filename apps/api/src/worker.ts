import { env } from "./config/env";
import { logger } from "./logger";
import { startWorkers } from "./queue/worker";
import { closeQueues } from "./queue/queues";
import { closeRedis } from "./queue/redis";
import { prisma } from "./lib/db";
import { checkPendingMigrations, formatMigrationError } from "./services/migrations";
import { logStartupLlmEndpoint } from "./services/llm";

async function main() {
  // Validate env (fail-fast) but allow missing REDIS_URL to be reported clearly.
  env();
  if (!process.env.REDIS_URL) {
    logger.fatal("REDIS_URL is required to start the worker");
    process.exit(1);
  }

  logStartupLlmEndpoint();
  const migrationCheck = await checkPendingMigrations();
  if (!migrationCheck.ok) {
    logger.error(
      { pending: migrationCheck.pending, error: migrationCheck.error ?? null },
      formatMigrationError(migrationCheck)
    );
  }

  const { stop, workerId } = startWorkers();
  logger.info({ workerId }, "SiteSEO worker started");

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, "Worker shutting down gracefully");
    try {
      await stop();
      await closeQueues();
      await closeRedis();
      await prisma.$disconnect();
    } catch (err) {
      logger.error({ err: err instanceof Error ? err.message : String(err) }, "Error during worker shutdown");
    } finally {
      process.exit(0);
    }
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  process.on("uncaughtException", (err) => {
    logger.fatal({ err: err.message }, "Worker uncaught exception");
    void shutdown("uncaughtException");
  });
  process.on("unhandledRejection", (reason) => {
    logger.fatal({ err: String(reason) }, "Worker unhandled rejection");
    void shutdown("unhandledRejection");
  });
}

main().catch((err) => {
    console.error(err);
  process.exit(1);
});
