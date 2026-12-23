import { describe, expect, it } from "vitest";
import { adminHeaders, createTestApp } from "./test-app.js";

describe("HTTP middleware", () => {
  it("adds baseline security headers", async () => {
    const { app } = createTestApp();
    const response = await app.request("/health");
    const csp = response.headers.get("content-security-policy") ?? "";

    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).not.toContain("script-src 'self' 'unsafe-inline'");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("x-frame-options")).toBe("DENY");
    expect(response.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
  });

  it("applies server-configured site origins to public API CORS", async () => {
    const { app } = createTestApp({ env: { JANUA_ALLOWED_ORIGINS: "https://allowed-from-server.example" } });
    const allowed = await app.request("/api/widget-config?siteToken=dev-site-token", {
      headers: { Origin: "https://allowed-from-server.example" },
    });
    const denied = await app.request("/api/widget-config?siteToken=dev-site-token", {
      headers: { Origin: "https://initial.example" },
    });

    expect(allowed.headers.get("access-control-allow-origin")).toBe("https://allowed-from-server.example");
    expect(denied.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("rate limits admin requests per admin key", async () => {
    const { app } = createTestApp({ env: { JANUA_ADMIN_RATE_LIMIT_MAX: "1" } });

    const first = await app.request("/api/admin/leads", { headers: adminHeaders() });
    const second = await app.request("/api/admin/leads", { headers: adminHeaders() });

    expect(first.status).toBe(200);
    expect(second.status).toBe(429);
  });

  it("rate limits public widget endpoints", async () => {
    const { app } = createTestApp({ env: { JANUA_RATE_LIMIT_MAX: "1", JANUA_TRUST_PROXY: "true" } });
    const headers = { "x-forwarded-for": "203.0.113.10" };

    const first = await app.request("/api/widget-config?siteToken=dev-site-token", { headers });
    const second = await app.request("/api/widget-config?siteToken=dev-site-token", { headers });
    const body = await second.json();

    expect(first.status).toBe(200);
    expect(second.status).toBe(429);
    expect(body.error.code).toBe("RATE_LIMITED");
  });

  it("does not trust spoofed proxy headers unless explicitly configured", async () => {
    const { app } = createTestApp({ env: { JANUA_RATE_LIMIT_MAX: "1" } });

    const first = await app.request("/api/widget-config?siteToken=dev-site-token", {
      headers: { "x-forwarded-for": "203.0.113.20" },
    });
    const second = await app.request("/api/widget-config?siteToken=dev-site-token", {
      headers: { "x-forwarded-for": "203.0.113.21" },
    });

    expect(first.status).toBe(200);
    expect(second.status).toBe(429);
  });

  it("applies a stricter rate limit to repeated chat turns", async () => {
    const { app } = createTestApp({ env: { JANUA_CHAT_RATE_LIMIT_MAX: "1", JANUA_TRUST_PROXY: "true" } });
    const body = {
      conversationId: "conv_rate_limit",
      visitorId: "visitor_rate_limit",
      siteToken: "dev-site-token",
      message: "Can I book a massage?",
    };
    const headers = { "Content-Type": "application/json", "x-forwarded-for": "203.0.113.30" };

    const first = await app.request("/api/chat", {
      method: "POST",
      body: JSON.stringify(body),
      headers,
    });
    const second = await app.request("/api/chat", {
      method: "POST",
      body: JSON.stringify({ ...body, message: "Can I book now?" }),
      headers,
    });
    const error = await second.json();

    expect(first.status).toBe(200);
    expect(second.status).toBe(429);
    expect(error.error.code).toBe("RATE_LIMITED");
  });

  it("applies the configured CORS allowlist", async () => {
    const { app } = createTestApp({ env: { JANUA_ALLOWED_ORIGINS: "https://allowed.example" } });

    const allowed = await app.request("/api/widget-config?siteToken=dev-site-token", {
      headers: { Origin: "https://allowed.example" },
    });
    const denied = await app.request("/api/widget-config?siteToken=dev-site-token", {
      headers: { Origin: "https://evil.example", "x-forwarded-for": "203.0.113.11" },
    });

    expect(allowed.headers.get("access-control-allow-origin")).toBe("https://allowed.example");
    expect(denied.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("normalizes allowed origin trailing slashes", async () => {
    const { app } = createTestApp({ env: { JANUA_ALLOWED_ORIGINS: "https://allowed.example/" } });
    const publicApi = await app.request("/api/widget-config?siteToken=dev-site-token", {
      headers: { Origin: "https://allowed.example" },
    });

    expect(publicApi.headers.get("access-control-allow-origin")).toBe("https://allowed.example");
  });
});
