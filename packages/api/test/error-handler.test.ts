import { sql } from "drizzle-orm";
import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  BadRequestError,
  ForbiddenError,
  NotFoundError,
  PayloadTooLargeError,
  TooManyRequestsError,
  UnauthorizedError,
} from "../src/common/error/app-error.js";
import { registerErrorHandler } from "../src/common/error/error-handler.js";
import { adminHeaders, createTestApp } from "./test-app.js";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("registerErrorHandler", () => {
  it("AppError becomes its status and code", async () => {
    const response = await appThatThrows(new NotFoundError("Lead not found")).request("/boom");

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({ error: { code: "NOT_FOUND", message: "Lead not found" } });
  });

  it.each([
    [new BadRequestError("bad"), 400, "REQUEST_INVALID"],
    [new UnauthorizedError("AUTH_INVALID", "who"), 401, "AUTH_INVALID"],
    [new UnauthorizedError("SITE_TOKEN_INVALID", "which"), 401, "SITE_TOKEN_INVALID"],
    [new ForbiddenError("no"), 403, "CORS_ORIGIN_DENIED"],
    [new PayloadTooLargeError("big"), 413, "REQUEST_TOO_LARGE"],
    [new TooManyRequestsError("slow"), 429, "RATE_LIMITED"],
  ])("maps %s to its status and code", async (error, status, code) => {
    const response = await appThatThrows(error).request("/boom");

    expect(response.status).toBe(status);
    await expect(response.json()).resolves.toEqual({ error: { code, message: error.message } });
  });

  it("ZodError becomes 400 REQUEST_INVALID naming the field", async () => {
    const result = z.object({ email: z.string().email(), name: z.string() }).safeParse({ email: "nope" });
    const response = await appThatThrows(result.error!).request("/boom");
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.error.code).toBe("REQUEST_INVALID");
    expect(body.error.message).toContain("email");
    expect(body.error.message).toContain("name");
  });

  it("unknown errors become a generic 500", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const response = await appThatThrows(new Error("db password is hunter2")).request("/boom");
    const text = await response.text();

    expect(response.status).toBe(500);
    expect(text).not.toContain("hunter2");
    expect(JSON.parse(text)).toEqual({ error: { code: "SERVER_ERROR", message: "Internal server error" } });
    expect(log).toHaveBeenCalledOnce();
    expect(log.mock.calls[0]?.[0]).toContain("hunter2");
  });

  it("unmatched routes return NOT_FOUND json", async () => {
    const response = await createTestApp().app.request("/api/nope");
    const body = await response.json();

    expect(response.status).toBe(404);
    expect(body.error.code).toBe("NOT_FOUND");
  });
});

describe("API error responses", () => {
  it("returns NOT_FOUND when updating a missing lead", async () => {
    const response = await createTestApp().app.request("/api/admin/leads/missing/status", {
      method: "PATCH",
      body: JSON.stringify({ status: "contacted" }),
      headers: adminHeaders(),
    });

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({ error: { code: "NOT_FOUND", message: "Lead not found" } });
  });

  it("returns NOT_FOUND when deleting a missing FAQ", async () => {
    const response = await createTestApp().app.request("/api/admin/knowledge/missing", {
      method: "DELETE",
      headers: adminHeaders(),
    });

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({ error: { code: "NOT_FOUND", message: "FAQ not found" } });
  });

  it("returns REQUEST_INVALID for a body that is not JSON", async () => {
    const response = await createTestApp().app.request("/api/chat", {
      method: "POST",
      body: "{not json",
      headers: { "Content-Type": "application/json" },
    });

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: { code: "REQUEST_INVALID", message: "Request body must be valid JSON" },
    });
  });

  it("names every invalid field of a request body", async () => {
    const response = await createTestApp().app.request("/api/chat", {
      method: "POST",
      body: JSON.stringify({ conversationId: "c", visitorId: 7, siteToken: "dev-site-token" }),
      headers: { "Content-Type": "application/json" },
    });
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(Object.keys(body)).toEqual(["error"]);
    expect(body.error.code).toBe("REQUEST_INVALID");
    expect(body.error.message).toMatch(/visitorId: .+; message: .+/);
  });

  it("returns REQUEST_INVALID for a body that is not sent as JSON", async () => {
    const response = await createTestApp().app.request("/api/chat", {
      method: "POST",
      body: "{}",
      headers: { "Content-Type": "text/plain" },
    });

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: { code: "REQUEST_INVALID", message: "Content-Type must be application/json" },
    });
  });

  it.each(["page=0", "page=two", "limit=0", "limit=101"])("returns REQUEST_INVALID for %s", async (query) => {
    const response = await createTestApp().app.request(`/api/admin/leads?${query}`, { headers: adminHeaders() });
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.error.code).toBe("REQUEST_INVALID");
    expect(body.error.message).toContain(`${query.split("=")[0]}: `);
  });

  it("does not leak internal errors from lead capture", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { app, db } = createTestApp();
    db.run(sql`CREATE TRIGGER fail BEFORE INSERT ON leads BEGIN SELECT RAISE(ABORT, 'db password is hunter2'); END`);
    const response = await app.request("/api/lead", {
      method: "POST",
      body: JSON.stringify({
        conversationId: "conv_leak",
        visitorId: "visitor_leak",
        siteToken: "dev-site-token",
        name: "Ada",
        message: "Please contact me",
      }),
      headers: { "Content-Type": "application/json" },
    });

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({
      error: { code: "SERVER_ERROR", message: "Internal server error" },
    });
  });

  it("reports a storage failure as a server error rather than a bad site token", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { app, db } = createTestApp();
    db.run(sql`DROP TABLE messages`);
    const response = await app.request("/api/conversation/restore", {
      method: "POST",
      body: JSON.stringify({ conversationId: "c", visitorId: "v", siteToken: "dev-site-token" }),
      headers: { "Content-Type": "application/json" },
    });

    expect(response.status).toBe(500);
  });

  it("keeps rate limit and CORS headers on 429 and logs the error code", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const { app } = createTestApp({
      env: { JANUA_RATE_LIMIT_MAX: "1" },
      requestLogging: true,
    });
    const url = "/api/widget-config?siteToken=dev-site-token";
    const init = { headers: { Origin: "https://site.example" } };
    await app.request(url, init);
    const limited = await app.request(url, init);

    expect(limited.status).toBe(429);
    expect(limited.headers.get("x-ratelimit-limit")).toBe("1");
    expect(limited.headers.get("x-ratelimit-remaining")).toBe("0");
    expect(limited.headers.get("x-ratelimit-reset")).toBeTruthy();
    expect(limited.headers.get("access-control-allow-origin")).toBe("https://site.example");
    expect(limited.headers.get("x-content-type-options")).toBe("nosniff");
    expect(JSON.parse(log.mock.calls.at(-1)?.[0] as string)).toMatchObject({
      status: 429,
      errorCode: "RATE_LIMITED",
    });
  });
});

function appThatThrows(error: Error) {
  const app = new Hono();
  registerErrorHandler(app);
  app.get("/boom", () => {
    throw error;
  });
  return app;
}
