import type { MiddlewareHandler } from "hono";

export interface SecurityHeadersOptions {
  enabled: boolean;
}

export function createSecurityHeadersMiddleware(
  options: SecurityHeadersOptions = { enabled: true },
): MiddlewareHandler {
  return async (c, next) => {
    if (options.enabled) {
      c.header("Content-Security-Policy", buildContentSecurityPolicy());
      c.header("X-Content-Type-Options", "nosniff");
      c.header("X-Frame-Options", "DENY");
      c.header("Referrer-Policy", "strict-origin-when-cross-origin");
      c.header("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
      c.header("Cross-Origin-Opener-Policy", "same-origin");
    }

    await next();
  };
}

function buildContentSecurityPolicy(): string {
  return [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https:",
    "connect-src 'self' http: https:",
  ].join("; ");
}
