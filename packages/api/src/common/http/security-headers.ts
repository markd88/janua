import type { MiddlewareHandler } from "hono";

export interface SecurityHeadersOptions {
  enabled: boolean;
  /** The paths of pages that a page of the same origin may show in a frame. Nothing may frame any other. */
  sameOriginFramePaths?: string[];
}

export function createSecurityHeadersMiddleware(
  options: SecurityHeadersOptions = { enabled: true },
): MiddlewareHandler {
  return async (c, next) => {
    if (options.enabled) {
      const isFrameable = options.sameOriginFramePaths?.includes(c.req.path) ?? false;
      c.header("Content-Security-Policy", buildContentSecurityPolicy(isFrameable ? "'self'" : "'none'"));
      c.header("X-Content-Type-Options", "nosniff");
      c.header("X-Frame-Options", isFrameable ? "SAMEORIGIN" : "DENY");
      c.header("Referrer-Policy", "strict-origin-when-cross-origin");
      c.header("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
      c.header("Cross-Origin-Opener-Policy", "same-origin");
    }

    await next();
  };
}

function buildContentSecurityPolicy(frameAncestors: "'self'" | "'none'"): string {
  return [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    `frame-ancestors ${frameAncestors}`,
    "form-action 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https:",
    "connect-src 'self' http: https:",
  ].join("; ");
}
