import { serve } from "@hono/node-server";
import { Hono } from "hono";
import type { AddressInfo } from "node:net";
import { describe, expect, it, onTestFinished } from "vitest";
import { clientAddress, clientAddressKey } from "../src/common/http/rate-limit.js";
import { adminHeaders, createTestApp } from "./test-app.js";

/** What `@hono/node-server` passes to the app with each request, reduced to the connection's address. */
function connectionFrom(remoteAddress: string | undefined) {
  return { incoming: { socket: { remoteAddress } } };
}

describe("clientAddress", () => {
  async function addressOf(trustProxy: boolean, headers: Record<string, string>, env?: object): Promise<string> {
    const app = new Hono().get("/", (c) => c.text(clientAddress(c, trustProxy)));
    const response = await app.request("/", { headers }, env);
    expect(response.status).toBe(200);
    return response.text();
  }

  it("uses the connection and ignores proxy headers when no proxy is trusted", async () => {
    const headers = { "x-forwarded-for": "203.0.113.1", "x-real-ip": "203.0.113.2" };

    expect(await addressOf(false, headers, connectionFrom("198.51.100.7"))).toBe("198.51.100.7");
    expect(await addressOf(false, headers)).toBe("unknown");
  });

  it.each([
    ["one address", "203.0.113.1", "203.0.113.1"],
    ["an address the client made up in front", "10.0.0.1, 203.0.113.1", "203.0.113.1"],
    ["extra spaces", " 10.0.0.1 ,  203.0.113.1  ", "203.0.113.1"],
    ["IPv6", "10.0.0.1, 2001:db8::1", "2001:db8::1"],
  ])("takes the last entry of X-Forwarded-For behind a trusted proxy: %s", async (_name, forwardedFor, expected) => {
    const headers = { "x-forwarded-for": forwardedFor, "x-real-ip": "203.0.113.2" };

    expect(await addressOf(true, headers, connectionFrom("198.51.100.7"))).toBe(expected);
  });

  it("falls back to X-Real-IP, then the connection, then a fixed value behind a trusted proxy", async () => {
    const connection = connectionFrom("198.51.100.7");

    expect(await addressOf(true, { "x-forwarded-for": " ", "x-real-ip": " 203.0.113.2 " }, connection)).toBe(
      "203.0.113.2",
    );
    expect(await addressOf(true, {}, connection)).toBe("198.51.100.7");
    expect(await addressOf(true, {}, connectionFrom(undefined))).toBe("unknown");
    expect(await addressOf(true, {})).toBe("unknown");
  });
});

describe("clientAddressKey", () => {
  async function keyOf(forwardedFor: string): Promise<string> {
    const app = new Hono().get("/", (c) => c.text(clientAddressKey(c, true)));
    const response = await app.request("/", { headers: { "x-forwarded-for": forwardedFor } });
    expect(response.status).toBe(200);
    return response.text();
  }

  it.each([
    ["addresses in one IPv6 /64", "2001:db8::1", "2001:db8:0:0:ffff:1:2:3"],
    ["spellings of one IPv6 network", "2001:DB8:0:1::", "2001:0db8:0000:0001:0:0:0:9"],
    ["an IPv4 address and its IPv4-mapped form", "203.0.113.5", "::ffff:203.0.113.5"],
    ["an IPv4 address and its hexadecimal IPv4-mapped form", "203.0.113.5", "::ffff:cb00:7105"],
    ["an IPv4 address with and without a port", "203.0.113.5", "203.0.113.5:49152"],
    ["an IPv6 address with and without a port", "2001:db8::1", "[2001:db8::1]:49152"],
    ["an IPv6 address with and without brackets", "2001:db8::1", "[2001:db8::1]"],
  ])("is the same for %s", async (_name, first, second) => {
    expect(await keyOf(second)).toBe(await keyOf(first));
  });

  it.each([
    ["different IPv6 /64 networks", "2001:db8:0:1::1", "2001:db8:0:2::1"],
    ["different IPv4 addresses", "203.0.113.5", "203.0.113.6"],
    ["different IPv4-mapped addresses", "::ffff:203.0.113.5", "::ffff:203.0.113.6"],
  ])("differs for %s", async (_name, first, second) => {
    expect(await keyOf(second)).not.toBe(await keyOf(first));
  });

  it.each(["not-an-address", "1.2.3", "2001:db8:::1", "[::1", "999.1.1.1:80", "[nonsense]:80"])(
    "keeps the malformed value %s as it is",
    async (value) => {
      expect(await keyOf(value)).toBe(value);
    },
  );
});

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

  it("lets only its own origin frame the widget preview", async () => {
    const response = await createTestApp().app.request("/widget-preview");
    const csp = response.headers.get("content-security-policy") ?? "";

    expect(csp).toContain("frame-ancestors 'self'");
    expect(csp).not.toContain("frame-ancestors 'none'");
    expect(response.headers.get("x-frame-options")).toBe("SAMEORIGIN");
    // Nothing else differs from the other pages.
    const demo = await createTestApp().app.request("/demo");
    expect(csp.replace("frame-ancestors 'self'", "frame-ancestors 'none'")).toBe(
      demo.headers.get("content-security-policy"),
    );
  });

  it.each([
    "/admin",
    "/demo",
    "/widget.js",
    "/api/widget.js",
    "/api/widget-config?siteToken=dev-site-token",
    "/api/admin/site",
    "/widget-preview/",
    "/widget-preview/x",
    "/x/widget-preview",
    "/demo?path=/widget-preview",
  ])("lets nobody frame %s", async (path) => {
    const response = await createTestApp().app.request(path);

    expect(response.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(response.headers.get("x-frame-options")).toBe("DENY");
  });

  it("sends no security headers when they are switched off", async () => {
    const { app } = createTestApp({ env: { JANUA_SECURITY_HEADERS_ENABLED: "false" } });
    for (const path of ["/widget-preview", "/demo"]) {
      const response = await app.request(path);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-security-policy")).toBeNull();
      expect(response.headers.get("x-frame-options")).toBeNull();
    }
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

  it("limits each connection address separately without a proxy", async () => {
    const { app } = createTestApp({ env: { JANUA_RATE_LIMIT_MAX: "1" } });
    const requestFrom = async (address: string) =>
      (await app.request("/api/widget-config?siteToken=dev-site-token", {}, connectionFrom(address))).status;

    expect(await requestFrom("198.51.100.1")).toBe(200);
    expect(await requestFrom("198.51.100.1")).toBe(429);
    expect(await requestFrom("198.51.100.2")).toBe(200);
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

describe("Request body limit", () => {
  const KB = 1024;
  const visitor = { conversationId: "conv_size", visitorId: "visitor_size", siteToken: "dev-site-token" };
  const chat = { ...visitor, message: "Can I book a massage?" };
  const lead = { ...visitor, name: "Ada", message: "Please contact me" };

  /** JSON of exactly `bytes` bytes. The extra field is ignored by the routes. */
  function jsonOfSize(body: object, bytes: number): string {
    const padding = bytes - JSON.stringify({ ...body, padding: "" }).length;
    return JSON.stringify({ ...body, padding: "x".repeat(padding) });
  }

  function post(path: string, body: BodyInit, headers: Record<string, string> = {}) {
    return { path, init: { method: "POST", body, headers: { "Content-Type": "application/json", ...headers } } };
  }

  async function expectTooLarge(response: Response): Promise<void> {
    expect(response.status).toBe(413);
    await expect(response.json()).resolves.toEqual({
      error: { code: "REQUEST_TOO_LARGE", message: "Request body must not be larger than 100 KB" },
    });
  }

  it.each([
    ["/api/chat", chat, 200],
    ["/api/lead", lead, 201],
  ])("accepts 100 KB and refuses more on %s", async (path, body, accepted) => {
    const { app } = createTestApp();
    const largest = post(path, jsonOfSize(body, 100 * KB));
    const tooLarge = post(path, jsonOfSize(body, 100 * KB + 1));

    expect((await app.request(path, largest.init)).status).toBe(accepted);
    await expectTooLarge(await app.request(path, tooLarge.init));
  });

  it("refuses a body by its Content-Length without reading it", async () => {
    const { path, init } = post("/api/chat", "{}", { "Content-Length": String(101 * KB) });

    await expectTooLarge(await createTestApp().app.request(path, init));
  });

  it("limits a chunked body, which has no Content-Length, and stops reading it", async () => {
    let chunksSent = 0;
    const chunked = new ReadableStream<Uint8Array>({
      pull(controller) {
        chunksSent += 1;
        controller.enqueue(new Uint8Array(KB).fill(0x20));
        if (chunksSent === 500) controller.close();
      },
    });
    const { path, init } = post("/api/chat", chunked, { "Transfer-Encoding": "chunked" });

    await expectTooLarge(await createTestApp().app.request(path, { ...init, duplex: "half" } as RequestInit));
    expect(chunksSent).toBeLessThan(110);
  });

  it.each([
    ["/api/chat", chat, 200],
    ["/api/lead", lead, 201],
  ])("accepts a small chunked body on %s from a real connection", async (path, body, accepted) => {
    let headers = new Headers();
    const { app } = createTestApp();
    const server = serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: (request, env) => {
        headers = request.headers;
        return app.fetch(request, env);
      },
    });
    onTestFinished(() => void server.close());
    await new Promise((resolve) => server.once("listening", resolve));
    const { port } = server.address() as AddressInfo;

    const { init } = post(path, new Blob([JSON.stringify(body)]).stream());
    const response = await fetch(`http://127.0.0.1:${port}${path}`, { ...init, duplex: "half" } as RequestInit);
    await response.text();

    expect(headers.get("transfer-encoding")).toBe("chunked");
    expect(headers.get("content-length")).toBeNull();
    expect(response.status).toBe(accepted);
  });

  it("reports a chunked body that breaks off as the client's error", async () => {
    const brokenOff = new ReadableStream({ start: (controller) => controller.error(new Error("aborted")) });
    const { path, init } = post("/api/chat", brokenOff, { "Transfer-Encoding": "chunked" });
    const response = await createTestApp().app.request(path, { ...init, duplex: "half" } as RequestInit);

    expect(response.status).toBe(400);
    expect((await response.json()).error.code).toBe("REQUEST_INVALID");
  });

  it("applies to Admin requests, also without a login", async () => {
    const { path, init } = post("/api/admin/login", jsonOfSize({ password: "wrong" }, 101 * KB));

    await expectTooLarge(await createTestApp().app.request(path, init));
  });

  it("lets the widget on another site read the refusal", async () => {
    const { path, init } = post("/api/chat", jsonOfSize(chat, 101 * KB), { Origin: "https://site.example" });
    const response = await createTestApp().app.request(path, init);

    expect(response.headers.get("access-control-allow-origin")).toBe("https://site.example");
    await expectTooLarge(response);
  });

  it("still limits each conversation separately", async () => {
    const { app } = createTestApp({ env: { JANUA_CHAT_RATE_LIMIT_MAX: "1" } });
    const statusFor = async (conversationId: string) => {
      const { path, init } = post("/api/chat", JSON.stringify({ ...chat, conversationId, visitorId: conversationId }));
      return (await app.request(path, init)).status;
    };

    expect(await statusFor("conv_a")).toBe(200);
    expect(await statusFor("conv_a")).toBe(429);
    expect(await statusFor("conv_b")).toBe(200);
  });
});
