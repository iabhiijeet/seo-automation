import { ErrorRequestHandler, NextFunction, Request, Response } from "express";
import { logger } from "../logger";

interface AppError extends Error {
  statusCode?: number;
  isOperational?: boolean;
}

export const errorHandler: ErrorRequestHandler = (
  err: AppError,
  _req: Request,
  res: Response,
  _next: NextFunction
) => {
  const statusCode = err.statusCode ?? 500;
  const isOperational = err.isOperational ?? false;

  logger.error(
    {
      err: err.message,
      stack: err.stack,
      statusCode,
      isOperational,
    },
    "Unhandled error"
  );

  if (process.env.NODE_ENV === "production" && !isOperational) {
    return res.status(500).json({ error: "Internal server error" });
  }

  return res.status(statusCode).json({
    error: err.message || "Internal server error",
    ...(process.env.NODE_ENV !== "production" && { stack: err.stack }),
  });
};

export function notFoundHandler(_req: Request, res: Response) {
  res.status(404).json({ error: "Not found" });
}
