export const ERROR_CODES = [
  "AUTH_INVALID",
  "CORS_ORIGIN_DENIED",
  "RATE_LIMITED",
  "REQUEST_INVALID",
  "REQUEST_TOO_LARGE",
  "SITE_TOKEN_INVALID",
  "NOT_FOUND",
  "CONFLICT",
  "SERVER_ERROR",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export type ApiErrorBody = {
  error: {
    code: ErrorCode;
    message: string;
  };
};

/** An expected failure. The central error handler turns it into its status, code and message. */
export class AppError extends Error {
  constructor(
    readonly status: 400 | 401 | 403 | 404 | 409 | 413 | 429 | 500,
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class BadRequestError extends AppError {
  constructor(message: string) {
    super(400, "REQUEST_INVALID", message);
  }
}

export class UnauthorizedError extends AppError {
  constructor(code: "AUTH_INVALID" | "SITE_TOKEN_INVALID", message: string) {
    super(401, code, message);
  }
}

export class ForbiddenError extends AppError {
  constructor(message: string) {
    super(403, "CORS_ORIGIN_DENIED", message);
  }
}

export class NotFoundError extends AppError {
  constructor(message: string) {
    super(404, "NOT_FOUND", message);
  }
}

export class ConflictError extends AppError {
  constructor(message: string) {
    super(409, "CONFLICT", message);
  }
}

export class PayloadTooLargeError extends AppError {
  constructor(message: string) {
    super(413, "REQUEST_TOO_LARGE", message);
  }
}

export class TooManyRequestsError extends AppError {
  constructor(message: string) {
    super(429, "RATE_LIMITED", message);
  }
}
