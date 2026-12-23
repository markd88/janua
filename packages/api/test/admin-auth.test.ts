import { describe, expect, it } from "vitest";
import { createAdminAuthDao } from "../src/admin-auth/admin-auth-dao.js";
import { createAdminAuthService } from "../src/admin-auth/admin-auth-service.js";
import { DEFAULT_ADMIN_KEY } from "../src/common/config/config-types.js";
import { openDatabase } from "../src/db/database.js";
import { adminHeaders, createTestApp, testConfig } from "./test-app.js";

describe("Admin auth API", () => {
  it("rejects admin requests without the admin key", async () => {
    const { app } = createTestApp();
    const response = await app.request("/api/admin/leads");
    const body = await response.json();

    expect(response.status).toBe(401);
    expect(body.error.code).toBe("AUTH_INVALID");
  });

  it("supports admin login sessions with httpOnly cookies", async () => {
    const { app } = createTestApp();

    const failed = await app.request("/api/admin/login", {
      method: "POST",
      body: JSON.stringify({ password: "wrong" }),
      headers: { "Content-Type": "application/json" },
    });
    expect(failed.status).toBe(401);

    const login = await app.request("/api/admin/login", {
      method: "POST",
      body: JSON.stringify({ password: DEFAULT_ADMIN_KEY }),
      headers: { "Content-Type": "application/json" },
    });
    const loginBody = await login.json();
    const cookie = login.headers.get("set-cookie") ?? "";

    expect(login.status).toBe(200);
    expect(loginBody).toMatchObject({ authenticated: true });
    expect(cookie).toContain("janua_admin_session=");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Lax");

    const settings = await app.request("/api/admin/settings", {
      headers: { Cookie: cookie },
    });
    expect(settings.status).toBe(200);

    const logout = await app.request("/api/admin/logout", {
      method: "POST",
      headers: { Cookie: cookie },
    });
    const cleared = logout.headers.get("set-cookie") ?? "";
    expect(logout.status).toBe(200);
    expect(cleared).toContain("Max-Age=0");

    const afterLogout = await app.request("/api/admin/session", {
      headers: { Cookie: cookie },
    });
    expect(afterLogout.status).toBe(401);
  });

  it("rejects a malformed session cookie like any other unknown session", async () => {
    const response = await createTestApp().app.request("/api/admin/session", {
      headers: { Cookie: "janua_admin_session=%E0%A4%A" },
    });

    expect(response.status).toBe(401);
  });

  it("uses the default admin password when no password is configured", () => {
    const adminAuthDao = createAdminAuthDao(openDatabase(":memory:"));

    const adminAuthService = createAdminAuthService({ adminAuthDao, config: testConfig() });

    const first = adminAuthService.ensureAccount();
    const second = adminAuthService.ensureAccount();

    expect(first).toEqual({ username: "admin", source: "default" });
    expect(second).toEqual({ username: "admin", source: "existing" });
  });

  it("uses configured agent admin password for login", async () => {
    const { app } = createTestApp({
      env: { JANUA_ADMIN_PASSWORD: "configured-admin-password" },
    });

    const defaultPassword = await app.request("/api/admin/login", {
      method: "POST",
      body: JSON.stringify({ password: DEFAULT_ADMIN_KEY }),
      headers: { "Content-Type": "application/json" },
    });
    const configuredPassword = await app.request("/api/admin/login", {
      method: "POST",
      body: JSON.stringify({ password: "configured-admin-password" }),
      headers: { "Content-Type": "application/json" },
    });

    expect(defaultPassword.status).toBe(401);
    expect(configuredPassword.status).toBe(200);
  });

  it("lets configured admin password replace an existing default password", async () => {
    const db = openDatabase(":memory:");
    const adminAuthDao = createAdminAuthDao(db);
    createAdminAuthService({ adminAuthDao, config: testConfig() }).ensureAccount();
    createAdminAuthService({
      adminAuthDao,
      config: testConfig({ JANUA_ADMIN_PASSWORD: "configured-admin-password" }),
    }).ensureAccount();
    const { app } = createTestApp({ db });

    const defaultPassword = await app.request("/api/admin/login", {
      method: "POST",
      body: JSON.stringify({ password: DEFAULT_ADMIN_KEY }),
      headers: { "Content-Type": "application/json" },
    });
    const configuredPassword = await app.request("/api/admin/login", {
      method: "POST",
      body: JSON.stringify({ password: "configured-admin-password" }),
      headers: { "Content-Type": "application/json" },
    });

    expect(defaultPassword.status).toBe(401);
    expect(configuredPassword.status).toBe(200);
  });

  it("accepts x-api-key for design-compatible admin auth", async () => {
    const { app } = createTestApp();
    const response = await app.request("/api/admin/leads", {
      headers: { "x-api-key": DEFAULT_ADMIN_KEY },
    });

    expect(response.status).toBe(200);
  });

  it("rejects the deprecated x-admin-key header", async () => {
    const { app } = createTestApp();
    const response = await app.request("/api/admin/leads", {
      headers: { "x-admin-key": DEFAULT_ADMIN_KEY },
    });

    expect(response.status).toBe(401);
  });

  it("allows same-origin admin requests", async () => {
    const { app } = createTestApp();
    const response = await app.request("https://janua.example/api/admin/leads", {
      headers: { ...adminHeaders(), Origin: "https://janua.example" },
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("checks origin and login before the request itself", async () => {
    const { app } = createTestApp();
    const invalid = { method: "POST", body: "{not json" };
    const crossOriginLogin = await app.request("/api/admin/login", {
      ...invalid,
      headers: { "Content-Type": "application/json", Origin: "https://evil.example" },
    });
    const loggedOut = await app.request("/api/admin/knowledge", {
      ...invalid,
      headers: { "Content-Type": "application/json" },
    });

    expect(crossOriginLogin.status).toBe(403);
    expect(loggedOut.status).toBe(401);
  });

  it("rejects cross-origin admin requests even with a valid admin key", async () => {
    const { app } = createTestApp({ env: { JANUA_ALLOWED_ORIGINS: "https://customer-site.example" } });
    const response = await app.request("https://janua.example/api/admin/leads", {
      headers: { ...adminHeaders(), Origin: "https://evil.example" },
    });
    const body = await response.json();

    expect(response.status).toBe(403);
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
    expect(body.error.code).toBe("CORS_ORIGIN_DENIED");
  });
});
