import { NextFunction, Request, Response } from "express";
import { logger } from "../logger";

export function requestIdMiddleware(req: Request, res: Response, next: NextFunction) {
  const requestId =
    (req.headers["x-request-id"] as string | undefined) ??
    crypto.randomUUID();
  res.setHeader("x-request-id", requestId);
  logger.child({ requestId });
  next();
}
