import { Request, Response } from "express";
import { prisma } from "../lib/db";
import { checkPendingMigrations, formatMigrationError } from "../services/migrations";

export async function healthHandler(_req: Request, res: Response) {
  const uptime = process.uptime();
  let dbStatus: string;
  let dbLatencyMs: number | null = null;

  try {
    const start = Date.now();
    await prisma.$queryRaw`SELECT 1`;
    dbLatencyMs = Date.now() - start;
    dbStatus = "connected";
  } catch {
    dbStatus = "error";
  }

  const migrations = await checkPendingMigrations();
  const healthy = dbStatus === "connected" && migrations.ok;

  const response = {
    status: healthy ? "ok" : "degraded",
    uptime,
    timestamp: new Date().toISOString(),
    checks: {
      database: {
        status: dbStatus,
        latencyMs: dbLatencyMs,
      },
      migrations: {
        status: migrations.ok ? "ok" : "pending",
        pending: migrations.pending,
        ...(migrations.error ? { error: migrations.error } : {}),
      },
    },
  };

  if (!migrations.ok) {
    console.error(`[/health] ${formatMigrationError(migrations)}`);
  }
  return res.status(healthy ? 200 : 503).json(response);
}
