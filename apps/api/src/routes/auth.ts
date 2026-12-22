import { Prisma } from "@prisma/client";
import { Request, Response } from "express";
import { z } from "zod";
import { prisma } from "../lib/db";
import { comparePassword, signToken } from "../lib/auth";
import { env } from "../config/env";
import { getRedis, getQueuePrefix } from "../queue/redis";

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

interface RateLimitEntry {
  count: number;
  firstAttempt: number;
}

// In-memory fallback (used only when Redis is unavailable, e.g. some unit tests)
const rateLimitMap = new Map<string, RateLimitEntry>();
const RATE_LIMIT_MAX = 5;
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes

function checkRateLimitMemory(key: string): { allowed: boolean; remaining: number; resetAt: number } {
  const now = Date.now();
  const entry = rateLimitMap.get(key);

  if (!entry || now - entry.firstAttempt > RATE_LIMIT_WINDOW_MS) {
    rateLimitMap.set(key, { count: 1, firstAttempt: now });
    return { allowed: true, remaining: RATE_LIMIT_MAX - 1, resetAt: now + RATE_LIMIT_WINDOW_MS };
  }

  if (entry.count >= RATE_LIMIT_MAX) {
    return { allowed: false, remaining: 0, resetAt: entry.firstAttempt + RATE_LIMIT_WINDOW_MS };
  }

  entry.count++;
  return { allowed: true, remaining: RATE_LIMIT_MAX - entry.count, resetAt: entry.firstAttempt + RATE_LIMIT_WINDOW_MS };
}

async function checkRateLimit(key: string): Promise<{ allowed: boolean; remaining: number; resetAt: number }> {
  // Prefer Redis so limits hold across restarts and processes.
  try {
    if (!process.env.REDIS_URL) return checkRateLimitMemory(key);
    const redis = getRedis();
    const redisKey = `${getQueuePrefix()}ratelimit:login:${key}`;
    const now = Date.now();
    const count = await redis.incr(redisKey);
    let ttlMs = await redis.pttl(redisKey);
    if (count === 1 || ttlMs < 0) {
      await redis.pexpire(redisKey, RATE_LIMIT_WINDOW_MS);
      ttlMs = RATE_LIMIT_WINDOW_MS;
    }
    const resetAt = now + ttlMs;
    if (count > RATE_LIMIT_MAX) {
      return { allowed: false, remaining: 0, resetAt };
    }
    return { allowed: true, remaining: Math.max(0, RATE_LIMIT_MAX - count), resetAt };
  } catch {
    return checkRateLimitMemory(key);
  }
}

async function writeAuditLog(
  workspaceId: string | null,
  userId: string | null,
  action: string,
  entityType: string,
  entityId: string | null,
  details: Record<string, unknown> | null,
  _ip: string | undefined,
) {
  await prisma.auditLog.create({
    data: {
      workspaceId,
      userId,
      action,
      entityType,
      entityId: entityId ?? "",
      details: details ? (details as unknown as Prisma.InputJsonValue) : Prisma.JsonNull,
    },
  });
}

const dummyHash = "$2a$12$invalid.hash.for.missing.user.example00000000";

export async function loginHandler(req: Request, res: Response) {
  const parseResult = loginSchema.safeParse(req.body);
  if (!parseResult.success) {
    return res.status(400).json({ error: "Invalid email or password" });
  }

  const { email, password } = parseResult.data;

  const rateLimitKey = `${req.ip}:${email}`;
  const rateLimit = await checkRateLimit(rateLimitKey);
  if (!rateLimit.allowed) {
    return res.status(429).json({
      error: "Too many login attempts. Please try again later.",
      retryAfter: Math.ceil((rateLimit.resetAt - Date.now()) / 1000),
    });
  }

  const user = await prisma.user.findUnique({
    where: { email },
    include: { workspace: true },
  });

  let isValid = false;
  if (user && user.isActive) {
    isValid = await comparePassword(password, user.passwordHash);
  } else if (user && !user.isActive) {
    isValid = false;
  } else {
    // User does not exist: compare against dummy hash to prevent timing-based user enumeration
    await comparePassword(password, dummyHash);
  }

  if (!isValid) {
    await writeAuditLog(
      null,
      null,
      "auth.login.failure",
      "User",
      null,
      { email, reason: "invalid_credentials" },
      req.ip,
    );
    return res.status(401).json({ error: "Invalid email or password" });
  }

  if (!user) {
    return res.status(401).json({ error: "Invalid email or password" });
  }

  const token = signToken({
    userId: user.id,
    workspaceId: user.workspaceId,
    role: user.role,
  });

  const configuration = env();
  const isProd = configuration.NODE_ENV === "production";
  const cookieSecure = configuration.COOKIE_SECURE && isProd;

  res.cookie("ssa_session", token, {
    httpOnly: true,
    sameSite: "lax",
    secure: cookieSecure,
    path: "/",
    maxAge: 12 * 60 * 60 * 1000,
  });

  await writeAuditLog(
    user.workspaceId,
    user.id,
    "auth.login.success",
    "User",
    user.id,
    { email },
    req.ip,
  );

  return res.json({
    user: {
      id: user.id,
      email: user.email,
      role: user.role,
      workspaceId: user.workspaceId,
    },
  });
}

export async function logoutHandler(req: Request, res: Response) {
  const userId = (req as any).user?.id;
  const workspaceId = (req as any).user?.workspaceId;

  res.clearCookie("ssa_session", {
    httpOnly: true,
    sameSite: "lax",
    secure: false,
    path: "/",
  });

  if (userId) {
    await writeAuditLog(
      workspaceId ?? null,
      userId,
      "auth.logout",
      "User",
      userId,
      null,
      req.ip,
    );
  }

  return res.json({ ok: true });
}

export async function meHandler(req: Request, res: Response) {
  const user = (req as any).user;
  if (!user) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  return res.json({
    id: user.id,
    email: user.email,
    role: user.role,
    workspaceId: user.workspaceId,
  });
}

export { loginSchema, rateLimitMap };
