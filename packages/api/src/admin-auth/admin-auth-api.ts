import { createHash } from "node:crypto";
import { Hono, type Context } from "hono";
import { z } from "zod";
import type { AppConfig } from "../common/config/config-types.js";
import { ForbiddenError, UnauthorizedError } from "../common/error/app-error.js";
import { readJsonBody } from "../common/http/json-body.js";
import type { AdminAuthService } from "./admin-auth-service.js";
import { hashSessionToken } from "./password-util.js";

const ADMIN_SESSION_COOKIE = "janua_admin_session";

const adminLoginSchema = z.object({
  password: z.string().min(1).max(1_000),
});

/**
 * Login and logout, plus the guard for every other `/api/admin/*` route.
 * Mount it before the APIs that define those routes: the guard only covers what is registered after it.
 */
export function createAdminAuthApi({
  adminAuthService,
  config,
}: {
  adminAuthService: AdminAuthService;
  config: AppConfig;
}): Hono {
  const api = new Hono();

  api.post("/api/admin/login", async (c) => {
    assertSameOrigin(c);
    const { password } = adminLoginSchema.parse(await readJsonBody(c));
    const { token, expiresAt } = adminAuthService.login(password);
    c.header("Set-Cookie", buildSessionCookie(token, expiresAt, config.production));
    return c.json({ authenticated: true, expiresAt });
  });

  api.post("/api/admin/logout", (c) => {
    assertSameOrigin(c);
    adminAuthService.logout(readCookie(c, ADMIN_SESSION_COOKIE));
    c.header("Set-Cookie", clearSessionCookie(config.production));
    return c.json({ success: true });
  });

  api.use("/api/admin/*", async (c, next) => {
    assertSameOrigin(c);
    const admin = adminAuthService.authenticate({
      sessionToken: readCookie(c, ADMIN_SESSION_COOKIE),
      apiKey: readApiKey(c),
    });
    if (!admin) throw new UnauthorizedError("AUTH_INVALID", "Admin login required");
    await next();
  });

  api.get("/api/admin/session", (c) => c.json({ authenticated: true }));

  return api;
}

/** Limits each session or API key separately. */
export function adminRateLimitKey(c: Context): string {
  const sessionToken = readCookie(c, ADMIN_SESSION_COOKIE);
  if (sessionToken) return `admin-session:${hashSessionToken(sessionToken).slice(0, 16)}`;
  const apiKey = readApiKey(c);
  if (!apiKey) return "admin:anonymous";
  return `admin:${createHash("sha256").update(apiKey).digest("hex").slice(0, 16)}`;
}

function assertSameOrigin(c: Context): void {
  if (!isSameOriginRequest(c)) throw new ForbiddenError("Admin API requires a same-origin request");
}

function isSameOriginRequest(c: Context): boolean {
  const fetchSite = c.req.header("sec-fetch-site");
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") return false;

  const origin = c.req.header("Origin");
  if (!origin) return true;

  try {
    return new URL(origin).origin === new URL(c.req.url).origin;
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
    if (rawKey === name) return decodeURIComponent(rawValue.join("="));
  }
  return undefined;
}

function buildSessionCookie(token: string, expiresAt: string, production: boolean): string {
  const secure = production ? "; Secure" : "";
  const maxAge = Math.max(0, Math.floor((Date.parse(expiresAt) - Date.now()) / 1000));
  return `${ADMIN_SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

function clearSessionCookie(production: boolean): string {
  const secure = production ? "; Secure" : "";
  return `${ADMIN_SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
}
