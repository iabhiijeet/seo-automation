export class ConnectorError extends Error {
  readonly code: string;
  readonly statusCode: number;
  readonly isOperational = true;

  constructor(code: string, message: string, statusCode: number) {
    super(message);
    this.name = "ConnectorError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

export class AuthError extends ConnectorError {
  constructor(message = "Authentication failed") {
    super("AUTH_ERROR", message, 401);
    this.name = "AuthError";
  }
}

export class PermissionError extends ConnectorError {
  constructor(message = "Permission denied") {
    super("PERMISSION_ERROR", message, 403);
    this.name = "PermissionError";
  }
}

export class NotFoundError extends ConnectorError {
  constructor(message = "Not found") {
    super("NOT_FOUND_ERROR", message, 404);
    this.name = "NotFoundError";
  }
}

export class RateLimitError extends ConnectorError {
  readonly retryAfterMs?: number;

  constructor(message = "Rate limited", retryAfterMs?: number) {
    super("RATE_LIMIT_ERROR", message, 429);
    this.name = "RateLimitError";
    this.retryAfterMs = retryAfterMs;
  }
}

export class TransientError extends ConnectorError {
  constructor(message = "Transient error") {
    super("TRANSIENT_ERROR", message, 502);
    this.name = "TransientError";
  }
}

export class ValidationError extends ConnectorError {
  constructor(message = "Validation error") {
    super("VALIDATION_ERROR", message, 400);
    this.name = "ValidationError";
  }
}

export class ConflictError extends ConnectorError {
  constructor(message = "Conflict") {
    super("CONFLICT_ERROR", message, 409);
    this.name = "ConflictError";
  }
}
