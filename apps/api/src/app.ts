import express, { Application } from "express";
import helmet from "helmet";
import cors from "cors";
import pinoHttp from "pino-http";
import cookieParser from "cookie-parser";
import { logger } from "./logger";
import { requestIdMiddleware } from "./middleware/requestId";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler";
import { loadUser, requireAuth, csrfProtection } from "./middleware/auth";
import { healthHandler } from "./routes/health";
import { loginHandler, logoutHandler, meHandler } from "./routes/auth";
import {
  createSiteHandler,
  listSitesHandler,
  getSiteHandler,
  updateSiteHandler,
  deleteSiteHandler,
  testSiteConnectionHandler,
} from "./routes/sites";

export function createApp(): Application {
  const app = express() as unknown as Application & { use: (arg: any) => void };

  app.use(pinoHttp({ logger }));
  app.use(requestIdMiddleware);
  app.use((req: any, res: any, next: any) => cookieParser()(req, res, next));
  app.use(helmet());
  app.use(
    cors({
      origin: false,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization", "x-request-id", "x-requested-with"],
    })
  );
  app.use(express.json({ limit: "1mb" }));

  // CSRF protection for state-changing requests under /api
  app.use((req: any, res: any, next: any) => {
    if (req.path.startsWith("/api")) {
      csrfProtection(req, res, next);
    } else {
      next();
    }
  });

  // Public routes (no auth required)
  app.get("/health", healthHandler);
  app.post("/api/auth/login", loginHandler);

  // Auth middleware applied to all other /api routes (deny by default)
  app.use("/api", loadUser);
  app.use("/api", requireAuth);

  app.post("/api/auth/logout", logoutHandler);
  app.get("/api/auth/me", meHandler);

  // Sites routes
  app.post("/api/sites", createSiteHandler);
  app.get("/api/sites", listSitesHandler);
  app.get("/api/sites/:id", getSiteHandler);
  app.patch("/api/sites/:id", updateSiteHandler);
  app.delete("/api/sites/:id", deleteSiteHandler);
  app.post("/api/sites/:id/test", testSiteConnectionHandler);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app as Application;
}

export { logger };
