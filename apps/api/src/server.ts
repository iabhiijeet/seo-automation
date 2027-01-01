import { createApp } from "./app";
import { logStartupLlmEndpoint } from "./services/llm";
import { env } from "./config/env";
import { logger } from "./logger";
import { checkPendingMigrations, formatMigrationError } from "./services/migrations";

let configuration: ReturnType<typeof env>;
try {
  configuration = env();
} catch (err) {
  logger.fatal({ err: (err as Error).message }, "Failed to load configuration");
  process.exit(1);
}

logStartupLlmEndpoint();
const app = createApp();
const port = configuration.PORT;

// Check migrations at startup; /health also reports degraded when pending.
void checkPendingMigrations().then((migrationCheck) => {
  if (!migrationCheck.ok) {
    logger.error(
      { pending: migrationCheck.pending, error: migrationCheck.error ?? null },
      formatMigrationError(migrationCheck)
    );
  }
});

const server = app.listen(port, () => {
  logger.info(
    { port, env: configuration.NODE_ENV },
    "SiteSEO Automator API started"
  );
});

process.on("uncaughtException", (err: Error) => {
  logger.fatal({ err: err.message, stack: err.stack }, "Uncaught exception");
  process.exit(1);
});

process.on("unhandledRejection", (reason: unknown) => {
  logger.fatal(
    { err: String(reason) },
    "Unhandled rejection"
  );
  process.exit(1);
});

export { server, app };
