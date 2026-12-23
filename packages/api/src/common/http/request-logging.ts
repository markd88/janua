import type { MiddlewareHandler } from "hono";
import type { ErrorCode } from "../error/app-error.js";

export interface RequestLogEntry {
  ts: string;
  level: "info" | "error";
  requestId: string;
  method: string;
  path: string;
  status: number;
  durationMs: number;
  errorCode?: ErrorCode;
}

export function createRequestLoggingMiddleware(): MiddlewareHandler {
  return async (c, next) => {
    const startedAt = Date.now();
    const requestId = crypto.randomUUID();
    c.header("X-Request-Id", requestId);

    try {
      await next();
    } catch (error) {
      logRequest({
        ts: new Date().toISOString(),
        level: "error",
        requestId,
        method: c.req.method,
        path: c.req.path,
        status: 500,
        durationMs: Date.now() - startedAt,
        errorCode: "SERVER_ERROR",
      });
      throw error;
    }

    const status = c.res.status;
    logRequest({
      ts: new Date().toISOString(),
      level: status >= 500 ? "error" : "info",
      requestId,
      method: c.req.method,
      path: c.req.path,
      status,
      durationMs: Date.now() - startedAt,
      errorCode: c.get("januaErrorCode") as ErrorCode | undefined,
    });
  };
}

function logRequest(entry: RequestLogEntry): void {
  console.log(JSON.stringify(entry));
}
