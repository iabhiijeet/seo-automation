import { NextFunction, Request, Response } from "express";
import { verifyToken } from "../lib/auth";
import { env } from "../config/env";
import { prisma } from "../lib/db";

interface AuthRequest extends Request {
  user?: {
    id: string;
    email: string;
    role: string;
    workspaceId: string;
  };
}

export function requireAuth(req: AuthRequest, res: Response, next: NextFunction) {
  const token = req.cookies?.["ssa_session"];
  if (!token) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  try {
    const payload = verifyToken(token);
    req.user = {
      id: payload.userId,
      workspaceId: payload.workspaceId,
      role: payload.role,
      email: "", // filled by user loader if needed
    };
    next();
  } catch {
    return res.status(401).json({ error: "Unauthorized" });
  }
}

export async function loadUser(req: AuthRequest, res: Response, next: NextFunction) {
  const token = req.cookies?.["ssa_session"];
  if (!token) {
    return next();
  }

  try {
    const payload = verifyToken(token);
    const user = await prisma.user.findUnique({
      where: { id: payload.userId },
      select: { id: true, email: true, role: true, workspaceId: true, isActive: true },
    });

    if (!user || !user.isActive) {
      res.clearCookie("ssa_session", {
        httpOnly: true,
        sameSite: "lax",
        secure: false,
        path: "/",
      });
      return res.status(401).json({ error: "Unauthorized" });
    }

    req.user = {
      id: user.id,
      email: user.email,
      role: user.role,
      workspaceId: user.workspaceId,
    };
    next();
  } catch {
    res.clearCookie("ssa_session", {
      httpOnly: true,
      sameSite: "lax",
      secure: false,
      path: "/",
    });
    return res.status(401).json({ error: "Unauthorized" });
  }
}

export function requireRole(...allowedRoles: string[]) {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({ error: "Unauthorized" });
    }
    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({ error: "Forbidden" });
    }
    next();
  };
}

const STATE_CHANGING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function csrfProtection(req: Request, res: Response, next: NextFunction) {
  if (!STATE_CHANGING_METHODS.has(req.method)) {
    return next();
  }

  const isApiRoute = req.path.startsWith("/api");
  if (!isApiRoute) {
    return next();
  }

  const requestedWith = req.headers["x-requested-with"];
  const contentType = req.headers["content-type"];

  const hasCsrfHeader = requestedWith === "ssa";
  const hasJsonContentType = typeof contentType === "string" && contentType.includes("application/json");

  if (!hasCsrfHeader && !hasJsonContentType) {
    return res.status(403).json({ error: "CSRF token required" });
  }

  next();
}

export { AuthRequest };
