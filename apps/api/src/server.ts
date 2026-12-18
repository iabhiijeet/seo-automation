import { createApp } from "./app";
import { env } from "./config/env";
import { logger } from "./logger";

let configuration: ReturnType<typeof env>;
try {
  configuration = env();
} catch (err) {
  logger.fatal({ err: (err as Error).message }, "Failed to load configuration");
  process.exit(1);
}

const app = createApp();
const port = configuration.PORT;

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
