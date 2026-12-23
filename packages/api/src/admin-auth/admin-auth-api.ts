import { createHash } from "node:crypto";
import { createRoute, type OpenAPIHono } from "@hono/zod-openapi";
import type { Context, MiddlewareHandler } from "hono";
import { z } from "zod";
import type { AppConfig } from "../common/config/config-types.js";
import { ForbiddenError, UnauthorizedError } from "../common/error/app-error.js";
import { ADMIN_SECURITY, errorResponses, jsonBody, jsonResponse } from "../common/http/api-contract.js";
import { createApiRouter } from "../common/http/api-router.js";
import { clientAddressKey, type RateLimitKeyResolver } from "../common/http/rate-limit.js";
import type { AdminAuthService } from "./admin-auth-service.js";
import { hashSessionToken } from "./password-util.js";

const ADMIN_SESSION_COOKIE = "janua_admin_session";
export const ADMIN_LOGIN_PATH = "/api/admin/login";

const adminLoginRoute = createRoute({
  method: "post",
  path: ADMIN_LOGIN_PATH,
  operationId: "adminLogin",
  tags: ["Admin auth"],
  summary: "Sign in to the Admin",
  description: `Sets the \`${ADMIN_SESSION_COOKIE}\` cookie.`,
  request: { body: jsonBody(z.object({ password: z.string().min(1).max(1_000) }).meta({ id: "AdminLoginRequest" })) },
  responses: {
    200: jsonResponse(
      "Signed in.",
      z.object({ authenticated: z.literal(true), expiresAt: z.iso.datetime() }).meta({ id: "AdminLogin" }),
    ),
    ...errorResponses(400, 401, 403, 413),
  },
});

const adminLogoutRoute = createRoute({
  method: "post",
  path: "/api/admin/logout",
  operationId: "adminLogout",
  tags: ["Admin auth"],
  summary: "Sign out of the Admin",
  description: "Ends the session, if there is one, and clears its cookie.",
  responses: { 200: jsonResponse("Signed out.", z.object({ success: z.literal(true) })), ...errorResponses(403) },
});

const getAdminSessionRoute = createRoute({
  method: "get",
  path: "/api/admin/session",
  operationId: "getAdminSession",
  tags: ["Admin auth"],
  summary: "Check that the request is signed in",
  security: ADMIN_SECURITY,
  responses: {
    200: jsonResponse("Signed in.", z.object({ authenticated: z.literal(true) })),
    ...errorResponses(401, 403),
  },
});

/**
 * Refuses requests that a browser sent from another site. Put it before the limits, so that they do not count these.
 * The origin of `publicBaseUrl` is accepted too: behind a proxy that terminates TLS, the server sees another one.
 */
export function createSameOriginMiddleware(publicBaseUrl: string): MiddlewareHandler {
  const publicOrigin = publicBaseUrl ? new URL(publicBaseUrl).origin : undefined;
  return async (c, next) => {
    if (!isSameOriginRequest(c, publicOrigin)) throw new ForbiddenError("Admin API requires a same-origin request");
    await next();
  };
}

/**
 * Login and logout, plus the guard for every other `/api/admin/*` route.
 * Mount it before the APIs that define those routes: the guard only covers what is registered after it.
 * It relies on `createSameOriginMiddleware` having run.
 */
export function createAdminAuthApi({
  adminAuthService,
  config,
}: {
  adminAuthService: AdminAuthService;
  config: AppConfig;
}): OpenAPIHono {
  const api = createApiRouter();
  registerSecuritySchemes(api);

  api.openapi(adminLoginRoute, (c) => {
    const { token, expiresAt } = adminAuthService.login(c.req.valid("json").password);
    const maxAge = Math.max(0, Math.floor((Date.parse(expiresAt) - Date.now()) / 1000));
    c.header("Set-Cookie", sessionCookie(token, maxAge, isSecureSite(c, config.publicBaseUrl)));
    return c.json({ authenticated: true as const, expiresAt }, 200);
  });

  api.openapi(adminLogoutRoute, (c) => {
    adminAuthService.logout(readCookie(c, ADMIN_SESSION_COOKIE));
    c.header("Set-Cookie", sessionCookie("", 0, isSecureSite(c, config.publicBaseUrl)));
    return c.json({ success: true as const }, 200);
  });

  api.use("/api/admin/*", async (c, next) => {
    const admin = adminAuthService.authenticate({
      sessionToken: readCookie(c, ADMIN_SESSION_COOKIE),
      apiKey: readApiKey(c),
    });
    if (!admin) throw new UnauthorizedError("AUTH_INVALID", "Admin login required");
    await next();
  });

  api.openapi(getAdminSessionRoute, (c) => c.json({ authenticated: true as const }, 200));

  return api;
}

/**
 * Limits each valid session or API key separately on each path, and all other requests by address.
 * Those share one limit for every path: the guard answers on any path, so a new one must not allow more guesses.
 * Once it is used up, the address cannot use a valid API key either. Otherwise the key that is not refused would be
 * the right one, and guessing could go on. Sessions still work: their tokens are too long to guess.
 * Login attempts are not counted here but have their own, lower limit, so that other traffic from a shared address
 * cannot block signing in. That includes cross-site requests that `createSameOriginMiddleware` cannot recognize because
 * the browser sends neither `Origin` nor `Sec-Fetch-Site`, such as a GET to a plain HTTP address.
 */
export function createAdminRateLimitKeyResolver({
  adminAuthService,
  trustProxy,
}: {
  adminAuthService: AdminAuthService;
  trustProxy: boolean;
}): RateLimitKeyResolver {
  return (c) => {
    if (c.req.method === "POST" && c.req.path === ADMIN_LOGIN_PATH) return undefined;
    const anonymousKey = `admin-anon:${clientAddressKey(c, trustProxy)}`;
    const sessionToken = readCookie(c, ADMIN_SESSION_COOKIE);
    const apiKey = readApiKey(c);
    const credential = adminAuthService.identifyCredential({ sessionToken, apiKey });
    if (credential === "session" && sessionToken) {
      return { key: `admin-session:${hashSessionToken(sessionToken).slice(0, 16)}:${c.req.path}` };
    }
    if (credential === "api-key" && apiKey) {
      const keyHash = createHash("sha256").update(apiKey).digest("hex").slice(0, 16);
      return { key: `admin-key:${keyHash}:${c.req.path}`, blockedByKey: anonymousKey };
    }
    return { key: anonymousKey };
  };
}

/** Limits login attempts by address, whatever credentials the request carries. */
export function createAdminLoginRateLimitKeyResolver(trustProxy: boolean): RateLimitKeyResolver {
  return (c) => ({ key: `admin-login:${clientAddressKey(c, trustProxy)}` });
}

/** The names used by ADMIN_SECURITY. */
function registerSecuritySchemes({ openAPIRegistry }: OpenAPIHono): void {
  openAPIRegistry.registerComponent("securitySchemes", "adminSession", {
    type: "apiKey",
    in: "cookie",
    name: ADMIN_SESSION_COOKIE,
    description: "The session cookie set by adminLogin.",
  });
  openAPIRegistry.registerComponent("securitySchemes", "adminApiKey", {
    type: "apiKey",
    in: "header",
    name: "X-API-Key",
    description: "The Admin API key. No key is accepted unless one is configured.",
  });
  openAPIRegistry.registerComponent("securitySchemes", "adminBearer", {
    type: "http",
    scheme: "bearer",
    description: "The Admin API key as a bearer token.",
  });
}

function isSameOriginRequest(c: Context, publicOrigin: string | undefined): boolean {
  const fetchSite = c.req.header("sec-fetch-site");
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") return false;

  const origin = c.req.header("Origin");
  if (!origin) return true;

  try {
    const requestOrigin = new URL(origin).origin;
    return requestOrigin === publicOrigin || requestOrigin === new URL(c.req.url).origin;
  } catch {
    return false;
  }
}

function readApiKey(c: Context): string | undefined {
  const authorization = c.req.header("Authorization");
  const bearerToken = authorization?.startsWith("Bearer ") ? authorization.slice("Bearer ".length) : undefined;
  return bearerToken ?? c.req.header("x-api-key");
}

function readCookie(c: Context, name: string): string | undefined {
  const header = c.req.header("Cookie");
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const [rawKey, ...rawValue] = part.trim().split("=");
    if (rawKey === name) return rawValue.join("=");
  }
  return undefined;
}

/** Whether browsers use HTTPS. The request alone cannot tell behind a proxy, so the public URL decides if it is set. */
function isSecureSite(c: Context, publicBaseUrl: string): boolean {
  return new URL(publicBaseUrl || c.req.url).protocol === "https:";
}

function sessionCookie(token: string, maxAgeSeconds: number, secure: boolean): string {
  const attributes = `Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure ? "; Secure" : ""}`;
  return `${ADMIN_SESSION_COOKIE}=${token}; ${attributes}`;
}
