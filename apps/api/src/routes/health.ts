import { Request, Response } from "express";
import { prisma } from "../lib/db";

export async function healthHandler(_req: Request, res: Response) {
  const uptime = process.uptime();
  let dbStatus = "disconnected";
  let dbLatencyMs: number | null = null;

  try {
    const start = Date.now();
    await prisma.$queryRaw`SELECT 1`;
    dbLatencyMs = Date.now() - start;
    dbStatus = "connected";
  } catch {
    dbStatus = "error";
  }

  const response = {
    status: dbStatus === "connected" ? "ok" : "degraded",
    uptime,
    timestamp: new Date().toISOString(),
    checks: {
      database: {
        status: dbStatus,
        latencyMs: dbLatencyMs,
      },
    },
  };

  const statusCode = dbStatus === "connected" ? 200 : 503;
  return res.status(statusCode).json(response);
}
