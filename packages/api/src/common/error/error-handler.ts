import type { Context, Hono } from "hono";
import { ZodError } from "zod";
import { AppError, NotFoundError, type ApiErrorBody } from "./app-error.js";

/** Makes every failed request answer with `{ error: { code, message } }`. */
export function registerErrorHandler(app: Hono): void {
  app.onError((error, c) => {
    if (error instanceof AppError) return errorResponse(c, error);
    if (error instanceof ZodError) return errorResponse(c, new AppError(400, "REQUEST_INVALID", describeIssues(error)));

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
      path: c.req.path,
      error: error.message,
      stack: error.stack,
    }),
  );
}
