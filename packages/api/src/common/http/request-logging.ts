import type { Context, MiddlewareHandler } from "hono";
import { routePath } from "hono/route";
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
        path: loggedPath(c),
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
      path: loggedPath(c),
      status,
      durationMs: Date.now() - startedAt,
      errorCode: c.get("januaErrorCode") as ErrorCode | undefined,
    });
  };
}

/**
 * For a route whose path says something that must not be in the log: its lines have the pattern, such as `/things/:id`.
 * Goes before whatever can refuse the request, because a refused one is logged too.
 */
export function createPatternLoggingMiddleware(): MiddlewareHandler {
  return async (c, next) => {
    c.set("januaLoggedPath", routePath(c));
    await next();
  };
}

/** The path for a line of the log. Any other use of `c.req.path` for one could log what must not be there. */
export function loggedPath(c: Context): string {
  return (c.get("januaLoggedPath") as string | undefined) ?? c.req.path;
}

function logRequest(entry: RequestLogEntry): void {
  console.log(JSON.stringify(entry));
}
