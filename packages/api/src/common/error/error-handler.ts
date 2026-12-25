import type { Context, Env, Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { ZodError } from "zod";
import { loggedPath } from "../http/request-logging.js";
import { AppError, BadRequestError, NotFoundError, type ApiErrorBody } from "./app-error.js";

/** Makes every failed request answer with `{ error: { code, message } }`. */
export function registerErrorHandler<E extends Env>(app: Hono<E>): void {
  app.onError((error, c) => {
    if (error instanceof AppError) return errorResponse(c, error);
    if (error instanceof ZodError) return errorResponse(c, new BadRequestError(describeIssues(error)));
    if (error instanceof HTTPException && error.status < 500) return errorResponse(c, unreadableBodyError(error));

    logUnhandledError(c, error);
    return errorResponse(c, new AppError(500, "SERVER_ERROR", "Internal server error"));
  });
  app.notFound((c) => errorResponse(c, new NotFoundError("Not found")));
}

function errorResponse(c: Context, { status, code, message }: AppError): Response {
  // Read by the request logging middleware.
  c.set("januaErrorCode", code);
  return c.json<ApiErrorBody>({ error: { code, message } }, status);
}

/** Request validation throws an HTTPException when it cannot read the body: 415 for its type, 400 for its syntax. */
function unreadableBodyError({ status }: HTTPException): AppError {
  return new BadRequestError(
    status === 415 ? "Content-Type must be application/json" : "Request body must be valid JSON",
  );
}

function describeIssues(error: ZodError): string {
  return error.issues.map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`).join("; ");
}

function logUnhandledError(c: Context, error: Error): void {
  console.error(
    JSON.stringify({
      ts: new Date().toISOString(),
      level: "error",
      event: "server.unhandled_error",
      method: c.req.method,
      path: loggedPath(c),
      error: error.message,
      stack: error.stack,
    }),
  );
}
