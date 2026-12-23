import { randomUUID } from "node:crypto";
import type { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAdminAuthDao } from "../src/admin-auth/admin-auth-dao.js";
import { createAdminAuthService } from "../src/admin-auth/admin-auth-service.js";
import { DEFAULT_ADMIN_KEY } from "../src/common/config/config-types.js";
import { openDatabase, type Database } from "../src/db/database.js";
import { hashPassword, hashSessionToken } from "../src/admin-auth/password-util.js";
import { adminHeaders, createTestApp, TEST_ADMIN_API_KEY, testConfig } from "./test-app.js";

function login(app: Hono, password: string, headers: Record<string, string> = {}, server = "http://localhost") {
  return app.request(`${server}/api/admin/login`, {
    method: "POST",
    body: JSON.stringify({ password }),
    headers: { "Content-Type": "application/json", ...headers },
  });
}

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
      headers: { "x-api-key": TEST_ADMIN_API_KEY },
    });

    expect(response.status).toBe(200);
  });

  it("rejects the deprecated x-admin-key header", async () => {
    const { app } = createTestApp();
    const response = await app.request("/api/admin/leads", {
      headers: { "x-admin-key": TEST_ADMIN_API_KEY },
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

describe("Admin API key", () => {
  async function statusOf(app: Hono, headers: Record<string, string>): Promise<number> {
    return (await app.request("/api/admin/session", { headers })).status;
  }

  it.each([DEFAULT_ADMIN_KEY, "undefined", ""])(
    "accepts no key, such as '%s', when none is configured",
    async (key) => {
      const { app } = createTestApp({ env: { JANUA_ADMIN_API_KEY: "" } });

      expect(await statusOf(app, { "x-api-key": key })).toBe(401);
      expect(await statusOf(app, { Authorization: `Bearer ${key}` })).toBe(401);
    },
  );

  it("accepts only the configured key", async () => {
    const { app } = createTestApp({ env: { JANUA_ADMIN_API_KEY: "a-configured-api-key" } });

    expect(await statusOf(app, { "x-api-key": "a-configured-api-key" })).toBe(200);
    expect(await statusOf(app, { Authorization: "Bearer a-configured-api-key" })).toBe(200);
    for (const key of ["b-configured-api-key", "a-configured-api-ke", "a-configured-api-key-2", DEFAULT_ADMIN_KEY]) {
      expect(await statusOf(app, { "x-api-key": key })).toBe(401);
    }
  });

  it("accepts a request with one valid credential, whatever the other one is", async () => {
    const { app } = createTestApp();
    const session = (await login(app, DEFAULT_ADMIN_KEY)).headers.get("set-cookie") ?? "";

    expect(await statusOf(app, { Cookie: "janua_admin_session=made-up", "x-api-key": TEST_ADMIN_API_KEY })).toBe(200);
    expect(await statusOf(app, { Cookie: session, "x-api-key": "wrong" })).toBe(200);
  });

  it.each([
    { key: "", isShort: false },
    { key: "a".repeat(15), isShort: true },
    { key: "a".repeat(16), isShort: false },
  ])("reports that the key '$key' is short: $isShort", ({ key, isShort }) => {
    const { services } = createTestApp({ env: { JANUA_ADMIN_API_KEY: key } });

    expect(services.adminAuthService.hasShortApiKey()).toBe(isShort);
  });
});

describe("Changing the Admin password", () => {
  /** Starts the server again on the same database. */
  function restart(db: Database, env: NodeJS.ProcessEnv) {
    return createTestApp({ db, env }).app;
  }

  async function signIn(app: Hono, password: string): Promise<string> {
    const response = await login(app, password);
    expect(response.status).toBe(200);
    return response.headers.get("set-cookie") ?? "";
  }

  async function sessionStatus(app: Hono, cookie: string): Promise<number> {
    return (await app.request("/api/admin/session", { headers: { Cookie: cookie } })).status;
  }

  const HASH_A = hashPassword("password-a");

  it.each([
    ["another password", { JANUA_ADMIN_PASSWORD: "password-a" }, { JANUA_ADMIN_PASSWORD: "password-b" }],
    ["a hash", { JANUA_ADMIN_PASSWORD: "password-a" }, { JANUA_ADMIN_PASSWORD_HASH: hashPassword("password-b") }],
    ["a password after a hash", { JANUA_ADMIN_PASSWORD_HASH: HASH_A }, { JANUA_ADMIN_PASSWORD: "password-b" }],
  ])("ends every session when the server restarts with %s", async (_name, before, after) => {
    const db = openDatabase(":memory:");
    const cookie = await signIn(restart(db, before), "password-a");
    const app = restart(db, after);

    expect(await sessionStatus(app, cookie)).toBe(401);
    expect((await login(app, "password-a")).status).toBe(401);
    expect(await sessionStatus(app, await signIn(app, "password-b"))).toBe(200);
  });

  it.each([
    ["password", { JANUA_ADMIN_PASSWORD: "password-a" }, { JANUA_ADMIN_PASSWORD: "password-a" }],
    ["hash", { JANUA_ADMIN_PASSWORD_HASH: HASH_A }, { JANUA_ADMIN_PASSWORD_HASH: HASH_A }],
    ["password, no longer configured", { JANUA_ADMIN_PASSWORD: "password-a" }, {}],
  ])("keeps sessions and the stored hash when the server restarts with the same %s", async (_name, before, after) => {
    const db = openDatabase(":memory:");
    const cookie = await signIn(restart(db, before), "password-a");
    const storedHash = createAdminAuthDao(db).getUser("admin")?.passwordHash;
    const app = restart(db, after);

    expect(await sessionStatus(app, cookie)).toBe(200);
    expect(createAdminAuthDao(db).getUser("admin")?.passwordHash).toBe(storedHash);
  });
});

describe("usingDefaultCredentials", () => {
  it.each([
    ["the default password", {}, true],
    ["the default password set explicitly", { JANUA_ADMIN_PASSWORD: DEFAULT_ADMIN_KEY }, true],
    ["a hash of the default password", { JANUA_ADMIN_PASSWORD_HASH: hashPassword(DEFAULT_ADMIN_KEY) }, true],
    ["a password and no API key", { JANUA_ADMIN_PASSWORD: "strong-password" }, false],
    ["a password hash and no API key", { JANUA_ADMIN_PASSWORD_HASH: hashPassword("strong-password") }, false],
    [
      "a password and the old default API key",
      { JANUA_ADMIN_PASSWORD: "strong-password", JANUA_ADMIN_API_KEY: DEFAULT_ADMIN_KEY },
      true,
    ],
  ])("with %s", (_name, env, expected) => {
    const { services } = createTestApp({ env: { JANUA_ADMIN_API_KEY: "", ...env } });

    expect(services.adminAuthService.usingDefaultCredentials()).toBe(expected);
  });

  it("is false when the database holds another password from an earlier start", () => {
    const { db } = createTestApp({ env: { JANUA_ADMIN_PASSWORD: "strong-password" } });

    expect(createTestApp({ db }).services.adminAuthService.usingDefaultCredentials()).toBe(false);
  });
});

describe("Admin at a public URL", () => {
  const PROXIED_SERVER = "http://internal:3000";

  it.each([
    "https://chat.example.com",
    "https://chat.example.com/",
    "https://chat.example.com/janua/",
    "HTTPS://Chat.Example.com:443",
  ])("signs in behind a proxy that terminates TLS when the public URL is %s", async (publicUrl) => {
    const { app } = createTestApp({ env: { JANUA_PUBLIC_BASE_URL: publicUrl } });
    const response = await login(app, DEFAULT_ADMIN_KEY, { Origin: "https://chat.example.com" }, PROXIED_SERVER);

    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toMatch(/; Secure$/);
  });

  it.each([
    ["another site", { Origin: "https://evil.example" }],
    ["the public host without TLS", { Origin: "http://chat.example.com" }],
    ["another port of the public host", { Origin: "https://chat.example.com:8443" }],
    ["an opaque origin", { Origin: "null" }],
    ["a request marked as cross-site", { Origin: "https://chat.example.com", "Sec-Fetch-Site": "cross-site" }],
  ])("refuses %s", async (_name, headers) => {
    const { app } = createTestApp({ env: { JANUA_PUBLIC_BASE_URL: "https://chat.example.com" } });

    expect((await login(app, DEFAULT_ADMIN_KEY, headers, PROXIED_SERVER)).status).toBe(403);
  });

  it("refuses an origin that differs from the server's when there is no public URL", async () => {
    const { app } = createTestApp();
    const response = await login(app, DEFAULT_ADMIN_KEY, { Origin: "https://chat.example.com" }, PROXIED_SERVER);

    expect(response.status).toBe(403);
  });

  it.each([
    { publicUrl: "", server: "http://203.0.113.5:3000", secure: false },
    { publicUrl: "", server: "https://chat.example.com", secure: true },
    { publicUrl: "http://chat.example.com", server: "http://203.0.113.5:3000", secure: false },
    { publicUrl: "http://chat.example.com", server: "https://chat.example.com", secure: false },
    { publicUrl: "https://chat.example.com", server: "http://203.0.113.5:3000", secure: true },
  ])(
    "sets and clears a cookie with Secure $secure for public URL '$publicUrl' and server $server",
    async ({ publicUrl, server, secure }) => {
      const { app } = createTestApp({ env: { NODE_ENV: "production", JANUA_PUBLIC_BASE_URL: publicUrl } });
      const signedIn = await login(app, DEFAULT_ADMIN_KEY, { Origin: server }, server);
      const signedOut = await app.request(`${server}/api/admin/logout`, { method: "POST" });
      const attributes = (response: Response) =>
        response.headers
          .get("set-cookie")
          ?.split("; ")
          .slice(1)
          .filter((attribute) => !attribute.startsWith("Max-Age="));

      const expected = ["Path=/", "HttpOnly", "SameSite=Lax", ...(secure ? ["Secure"] : [])];
      expect(signedIn.status).toBe(200);
      expect(attributes(signedIn)).toEqual(expected);
      expect(attributes(signedOut)).toEqual(expected);
    },
  );
});

describe("Admin rate limits", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  async function statusOf(app: Hono, headers: Record<string, string>, path = "/api/admin/session"): Promise<number> {
    return (await app.request(path, { headers })).status;
  }

  it.each([
    ["session cookie", () => ({ Cookie: `janua_admin_session=${randomUUID()}` })],
    ["X-API-Key", () => ({ "x-api-key": randomUUID() })],
    ["bearer token", () => ({ Authorization: `Bearer ${randomUUID()}` })],
  ])("limits a caller that sends a new random %s each time", async (_name, headers) => {
    const { app } = createTestApp({ env: { JANUA_ADMIN_RATE_LIMIT_MAX: "3" } });

    for (let attempt = 0; attempt < 3; attempt += 1) expect(await statusOf(app, headers())).toBe(401);
    expect(await statusOf(app, headers())).toBe(429);
  });

  it("limits a caller that guesses keys on a new path each time", async () => {
    const { app } = createTestApp({ env: { JANUA_ADMIN_RATE_LIMIT_MAX: "1" } });
    const guess = () => statusOf(app, { "x-api-key": randomUUID() }, `/api/admin/${randomUUID()}`);

    expect(await guess()).toBe(401);
    expect(await guess()).toBe(429);
  });

  it("limits login attempts per address, also for the right password", async () => {
    const { app } = createTestApp({ env: { JANUA_ADMIN_LOGIN_RATE_LIMIT_MAX: "2", JANUA_TRUST_PROXY: "true" } });
    const attacker = { "x-forwarded-for": "203.0.113.1" };

    expect((await login(app, "wrong", attacker)).status).toBe(401);
    expect((await login(app, "wrong", attacker)).status).toBe(401);
    const limited = await login(app, "wrong", attacker);
    expect(limited.status).toBe(429);
    expect(limited.headers.get("x-ratelimit-limit")).toBe("2");
    expect((await login(app, DEFAULT_ADMIN_KEY, attacker)).status).toBe(429);

    expect((await login(app, DEFAULT_ADMIN_KEY, { "x-forwarded-for": "203.0.113.2" })).status).toBe(200);
  });

  it("does not count GET requests as login attempts, because another site can cause them", async () => {
    const { app } = createTestApp({ env: { JANUA_ADMIN_LOGIN_RATE_LIMIT_MAX: "2" } });

    for (let attempt = 0; attempt < 4; attempt += 1) expect(await statusOf(app, {}, "/api/admin/login")).toBe(401);
    expect((await login(app, DEFAULT_ADMIN_KEY)).status).toBe(200);
  });

  it("lets an address sign in after it used up the general limit, because another site can cause that", async () => {
    const { app } = createTestApp({ env: { JANUA_ADMIN_RATE_LIMIT_MAX: "2" } });

    for (const status of [401, 401, 429]) expect(await statusOf(app, {})).toBe(status);
    expect((await login(app, DEFAULT_ADMIN_KEY)).status).toBe(200);
  });

  it("limits a caller that guesses keys with OPTIONS requests", async () => {
    const { app } = createTestApp({ env: { JANUA_ADMIN_RATE_LIMIT_MAX: "2" } });
    const guess = async (key: string) =>
      (await app.request("/api/admin/leads", { method: "OPTIONS", headers: { "x-api-key": key } })).status;

    expect(await guess("wrong-1")).toBe(401);
    expect(await guess("wrong-2")).toBe(401);
    expect(await guess("wrong-3")).toBe(429);
    expect(await guess(TEST_ADMIN_API_KEY)).toBe(429);
  });

  it("does not reveal the right API key once an address has used up its guesses", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { app } = createTestApp({ env: { JANUA_ADMIN_RATE_LIMIT_MAX: "2", JANUA_TRUST_PROXY: "true" } });
    const attacker = { "x-forwarded-for": "203.0.113.1" };
    const elsewhere = { "x-forwarded-for": "203.0.113.2" };
    const session = { Cookie: (await login(app, DEFAULT_ADMIN_KEY, elsewhere)).headers.get("set-cookie") ?? "" };
    const request = (key: string, headers = attacker) =>
      app.request("/api/admin/session", { headers: { ...headers, "x-api-key": key } });

    expect((await request("wrong-1")).status).toBe(401);
    expect((await request("wrong-2")).status).toBe(401);
    const wrong = await request("wrong-3");
    const right = await request(TEST_ADMIN_API_KEY);
    expect([wrong.status, right.status]).toEqual([429, 429]);
    expect(Object.fromEntries(right.headers)).toEqual(Object.fromEntries(wrong.headers));
    expect(await right.json()).toEqual(await wrong.json());

    expect(await statusOf(app, { ...attacker, ...session })).toBe(200);
    expect((await request(TEST_ADMIN_API_KEY, elsewhere)).status).toBe(200);

    vi.advanceTimersByTime(60_001);
    expect((await request(TEST_ADMIN_API_KEY)).status).toBe(200);
  });

  it("does not count refused cross-origin requests", async () => {
    const { app } = createTestApp({
      env: { JANUA_ADMIN_LOGIN_RATE_LIMIT_MAX: "2", JANUA_ADMIN_RATE_LIMIT_MAX: "2" },
    });

    for (let attempt = 0; attempt < 4; attempt += 1) {
      expect((await login(app, "wrong", { Origin: "https://evil.example" })).status).toBe(403);
    }
    expect((await login(app, DEFAULT_ADMIN_KEY)).status).toBe(200);
  });

  it("counts a valid credential by itself, even next to an invalid one", async () => {
    const { app } = createTestApp({ env: { JANUA_ADMIN_RATE_LIMIT_MAX: "2" } });
    const session = { Cookie: (await login(app, DEFAULT_ADMIN_KEY)).headers.get("set-cookie") ?? "" };
    const invalidSession = { Cookie: "janua_admin_session=made-up" };
    const apiKey = { "x-api-key": TEST_ADMIN_API_KEY };

    expect(await statusOf(app, { ...session, "x-api-key": "wrong" })).toBe(200);
    expect(await statusOf(app, session)).toBe(200);
    expect(await statusOf(app, session)).toBe(429);
    expect(await statusOf(app, { ...invalidSession, ...apiKey })).toBe(200);
    expect(await statusOf(app, apiKey)).toBe(200);
    expect(await statusOf(app, apiKey)).toBe(429);
    // None of the requests so far counts as anonymous.
    expect(await statusOf(app, invalidSession)).toBe(401);
    expect(await statusOf(app, invalidSession)).toBe(401);
    expect(await statusOf(app, invalidSession)).toBe(429);
  });

  it("identifies a credential without recording that the session was used", () => {
    const adminAuthDao = createAdminAuthDao(openDatabase(":memory:"));
    const service = createAdminAuthService({ adminAuthDao, config: testConfig() });
    service.ensureAccount();
    const signedInAt = new Date("2026-01-01T00:00:00.000Z");
    const later = new Date("2026-01-02T00:00:00.000Z");
    const { token } = service.login(DEFAULT_ADMIN_KEY, signedInAt);

    expect(service.identifyCredential({ sessionToken: token }, later)).toBe("session");

    expect(adminAuthDao.getSession(hashSessionToken(token), later)?.lastSeenAt).toBe(signedInAt.toISOString());
  });
});
