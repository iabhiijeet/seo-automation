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
import {
  listLinksHandler,
  resolveLinksHandler,
  patchLinkHandler,
  putLinksHandler,
} from "./routes/links";
import {
  approveHandler,
  rejectHandler,
  editHandler,
  publishHandler,
  rollbackHandler,
  historyHandler,
} from "./routes/publish";
import { loginHandler, logoutHandler, meHandler } from "./routes/auth";
import {
  createSiteHandler,
  listSitesHandler,
  getSiteHandler,
  updateSiteHandler,
  deleteSiteHandler,
  testSiteConnectionHandler,
} from "./routes/sites";
import { siteProjectionHandler } from "./routes/projection";
import {
  importCsvHandler,
  importListingHandler,
  importRunsHandler,
  siteCountsHandler,
  listItemsHandler,
  getItemHandler,
  getItemSnapshotHandler,
  fetchItemHandler,
} from "./routes/import";
import { exportHandler, importGenericHandler } from "./routes/generic";
import {
  systemStatusHandler,
  statsHandler,
  contentHandler,
  contentPendingHandler,
  generateHandler,
  retryHandler,
} from "./routes/dashboard";
import {
  createBatchHandler,
  listBatchesHandler,
  getBatchHandler,
  pauseBatchHandler,
  resumeBatchHandler,
  cancelBatchHandler,
  retryFailedBatchHandler,
  queuesStatusHandler,
} from "./routes/batches";
import { getSettingsHandler, patchSettingsHandler } from "./routes/settings";
import {
  createListHandler,
  listListsHandler,
  getListHandler,
  listEntriesHandler,
  reportCsvHandler,
  patchListSettingsHandler,
  replanHandler,
  deleteListHandler,
  listListBatchesHandler,
  confirmListBatchHandler,
  pauseListHandler,
} from "./routes/lists";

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
  app.get("/api/sites/:id/projection", siteProjectionHandler as any);

  // Import routes
  app.post("/api/sites/:id/import/csv", importCsvHandler as any);
  app.post("/api/sites/:id/import/generic", importGenericHandler as any);
  app.get("/api/sites/:id/export", exportHandler as any);
  app.post("/api/sites/:id/import/listing", importListingHandler as any);
  app.get("/api/sites/:id/import/runs", importRunsHandler as any);
  app.get("/api/sites/:id/counts", siteCountsHandler as any);

  // Item routes
  app.get("/api/items", listItemsHandler as any);
  app.get("/api/items/:id", getItemHandler as any);
  app.get("/api/items/:id/snapshot", getItemSnapshotHandler as any);
  app.post("/api/items/:id/fetch", fetchItemHandler as any);

  // Link targets (Prompt #15)
  app.get("/api/items/:id/links", listLinksHandler as any);
  app.post("/api/items/:id/links", putLinksHandler as any);
  app.post("/api/items/:id/links/resolve", resolveLinksHandler as any);
  app.patch("/api/items/:id/links/:linkId", patchLinkHandler as any);

  // Approve / publish / verify / rollback (Prompt #16)
  app.post("/api/content/:id/approve", approveHandler as any);
  app.post("/api/content/:id/reject", rejectHandler as any);
  app.patch("/api/content/:id", editHandler as any);
  app.post("/api/items/:id/publish", publishHandler as any);
  app.post("/api/items/:id/rollback", rollbackHandler as any);
  app.get("/api/items/:id/history", historyHandler as any);

  // Dashboard / system / generate / retry (Prompts #18–#22)
  app.get("/api/system/status", systemStatusHandler as any);
  app.get("/api/stats", statsHandler as any);
  app.get("/api/content/pending", contentPendingHandler as any);
  app.get("/api/content/:id", contentHandler as any);
  app.post("/api/items/:id/generate", generateHandler as any);
  app.post("/api/items/:id/retry", retryHandler as any);

  // Batches / queues (Prompt #23)
  app.post("/api/batches", createBatchHandler as any);
  app.get("/api/batches", listBatchesHandler as any);
  app.get("/api/batches/:id", getBatchHandler as any);
  app.post("/api/batches/:id/pause", pauseBatchHandler as any);
  app.post("/api/batches/:id/resume", resumeBatchHandler as any);
  app.post("/api/batches/:id/cancel", cancelBatchHandler as any);
  app.post("/api/batches/:id/retry-failed", retryFailedBatchHandler as any);
  app.get("/api/queues/status", queuesStatusHandler as any);

  // Settings (Prompt #24 backend support)
  app.get("/api/settings", getSettingsHandler as any);
  app.patch("/api/settings", patchSettingsHandler as any);

  // Processing lists (Prompt #29)
  app.post("/api/sites/:id/lists", createListHandler as any);
  app.get("/api/lists", listListsHandler as any);
  app.get("/api/lists/:id", getListHandler as any);
  app.get("/api/lists/:id/entries", listEntriesHandler as any);
  app.get("/api/lists/:id/report.csv", reportCsvHandler as any);
  app.patch("/api/lists/:id/settings", patchListSettingsHandler as any);
  app.post("/api/lists/:id/replan", replanHandler as any);
  app.get("/api/lists/:id/batches", listListBatchesHandler as any);
  app.post("/api/lists/:id/batches/:number/confirm", confirmListBatchHandler as any);
  app.post("/api/lists/:id/pause", pauseListHandler as any);
  app.delete("/api/lists/:id", deleteListHandler as any);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app as Application;
}

export { logger };
