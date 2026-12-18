import express, { Application } from "express";
import helmet from "helmet";
import cors from "cors";
import pinoHttp from "pino-http";
import { logger } from "./logger";
import { requestIdMiddleware } from "./middleware/requestId";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler";
import { healthHandler } from "./routes/health";

export function createApp(): Application {
  const app = express();

  app.use(pinoHttp({ logger }));
  app.use(requestIdMiddleware);
  app.use(helmet());
  app.use(
    cors({
      origin: false,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization", "x-request-id"],
    })
  );
  app.use(express.json({ limit: "1mb" }));

  app.get("/health", healthHandler);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

export { logger };
