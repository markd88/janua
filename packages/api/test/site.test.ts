import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { closeDatabase, openDatabase } from "../src/db/database.js";
import { runFirstRunSetup } from "../src/site/first-run-service.js";
import { createSettingsDao } from "../src/site/settings-dao.js";
import { createSiteService } from "../src/site/site-service.js";
import { adminHeaders, createDemoKnowledgeService, createTestApp, testConfig } from "./test-app.js";

describe("Site API", () => {
  it("returns widget config for a valid site token", async () => {
    const { app } = createTestApp();
    const response = await app.request("/api/widget-config?siteToken=dev-site-token");

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      siteName: "Chat with us",
      leadForm: {
        name: { enabled: true, required: true },
        email: { enabled: true, required: false },
        phone: { enabled: true, required: false },
        company: { enabled: false, required: false },
      },
    });
  });

  it("rejects a bad site token", async () => {
    const { app } = createTestApp();
    const response = await app.request("/api/widget-config?siteToken=wrong-token");
    const body = await response.json();

    expect(response.status).toBe(401);
    expect(body.error.code).toBe("SITE_TOKEN_INVALID");
  });

  it("reports a missing site token as an invalid request", async () => {
    const response = await createTestApp().app.request("/api/widget-config");
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.error).toMatchObject({ code: "REQUEST_INVALID", message: expect.stringContaining("siteToken") });
  });

  it("serves the Admin SPA for deep links", async () => {
    const { app } = createTestApp();
    const response = await app.request("/admin/knowledge");
    const text = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/html");
    expect(text).toContain('<div id="app"></div>');
  });

  it("reads site install settings from server configuration", async () => {
    const { app } = createTestApp({ env: { JANUA_ALLOWED_ORIGINS: "https://initial.example" } });

    const read = await app.request("/api/admin/site", { headers: adminHeaders() });
    const initial = await read.json();

    expect(read.status).toBe(200);
    expect(initial.site.embedCode).toContain('/api/widget.js"');
    expect(initial.site.embedCode).toContain('data-token="dev-site-token"');
    expect(initial.site.embedCode).toContain("defer");
    expect(initial.site.embedCode).not.toContain("data-base-url=");
    expect(initial.site.baseUrl).toBe("http://localhost");
    expect(initial.site.widgetScriptUrl).toBe("http://localhost/api/widget.js");
    expect(initial.site.siteToken).toBeUndefined();
    expect(initial.site.allowedOrigins).toBeUndefined();
    expect(initial.site.widgetConfig).toBeUndefined();
  });

  it("does not expose an admin site settings write API in v0.1", async () => {
    const { app } = createTestApp();
    const update = await app.request("/api/admin/site", {
      method: "PUT",
      body: JSON.stringify({
        siteName: "Ada Repairs",
        allowedOrigins: ["https://ada.example", "http://localhost:5173"],
      }),
      headers: adminHeaders(),
    });

    expect(update.status).toBe(404);
  });

  it("returns unified admin settings with masked secret metadata", async () => {
    const { app } = createTestApp({
      env: {
        JANUA_ADMIN_API_KEY: "super-secret-admin-key-1234",
        JANUA_ALLOWED_ORIGINS: "https://allowed.example",
      },
    });

    const response = await app.request("/api/admin/settings", {
      headers: { Authorization: "Bearer super-secret-admin-key-1234" },
    });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.settings).toMatchObject({
      businessInfo: { businessName: "Janua Spa" },
      site: {},
      runtime: {
        rateLimitEnabled: true,
        securityHeadersEnabled: true,
      },
      secrets: {},
    });
    expect(JSON.stringify(body)).not.toContain("super-secret-admin-key-1234");
    expect(body.settings.agent).toBeUndefined();
    expect(body.settings.runtime.hardware).toBeUndefined();
    expect(body.settings.site.embedCode).toContain('/api/widget.js"');
    expect(body.settings.site.embedCode).toContain('data-token="dev-site-token"');
    expect(body.settings.site.embedCode).not.toContain("data-base-url=");
    expect(body.settings.site.siteToken).toBeUndefined();
    expect(body.settings.site.allowedOrigins).toBeUndefined();
    expect(body.settings.site.widgetConfig).toBeUndefined();
    expect(body.settings.secrets.openaiApiKey).toBeUndefined();
    expect(body.settings.secrets.leadWebhookUrl).toBeUndefined();
  });

  it("does not expose merchant admin agent settings", async () => {
    const { app } = createTestApp();
    const read = await app.request("/api/admin/agent-settings", {
      headers: adminHeaders(),
    });
    const update = await app.request("/api/admin/agent-settings", {
      method: "PUT",
      body: JSON.stringify({ llmProvider: "ollama" }),
      headers: adminHeaders(),
    });

    expect(read.status).toBe(404);
    expect(update.status).toBe(404);
  });

  it("does not expose merchant admin LLM benchmark operations", async () => {
    const { app } = createTestApp();
    const response = await app.request("/api/admin/llm/benchmark", {
      method: "POST",
      body: JSON.stringify({}),
      headers: adminHeaders(),
    });

    expect(response.status).toBe(404);
  });

  it("keeps an existing production site token and logs install instructions", async () => {
    const settingsDao = createSettingsDao(openDatabase(":memory:"));
    settingsDao.set("site_token", "dev-site-token");
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    try {
      const result = await runFirstRunSetup(
        createSiteService({
          settingsDao,
          knowledgeService: createDemoKnowledgeService(),
          config: testConfig({ NODE_ENV: "production" }),
        }),
        {
          publicBaseUrl: "https://janua.example",
          llmProvider: "fake",
        },
      );

      expect(result.siteToken).toBe("dev-site-token");
      expect(settingsDao.get("site_token")).toBe(result.siteToken);
      expect(logSpy).toHaveBeenCalledWith("Demo chat: https://janua.example/demo");
      expect(logSpy).toHaveBeenCalledWith(
        expect.stringContaining('Embed snippet: <script src="https://janua.example/api/widget.js"'),
      );
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("production is using the default dev-site-token"));
    } finally {
      logSpy.mockRestore();
      warnSpy.mockRestore();
    }
  });

  it.each([true, false])("shows a warning in the banner when the default credentials are in use: %s", async (inUse) => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);

    try {
      const { services } = createTestApp();
      await runFirstRunSetup(services.siteService, {
        publicBaseUrl: "https://janua.example",
        llmProvider: "fake",
        usingDefaultCredentials: inUse,
      });
      const lines = logSpy.mock.calls.map(([line]) => String(line));

      expect(lines.filter((line) => line.startsWith("WARNING: "))).toHaveLength(inUse ? 1 : 0);
    } finally {
      logSpy.mockRestore();
    }
  });

  it("generates a production site token only when none exists", async () => {
    const settingsDao = createSettingsDao(openDatabase(":memory:"));
    settingsDao.set("site_token", "");
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);

    try {
      const result = await runFirstRunSetup(
        createSiteService({
          settingsDao,
          knowledgeService: createDemoKnowledgeService(),
          config: testConfig({ NODE_ENV: "production" }),
        }),
        {
          publicBaseUrl: "https://janua.example",
          llmProvider: "fake",
        },
      );

      expect(result.siteToken).not.toBe("dev-site-token");
      expect(settingsDao.get("site_token")).toBe(result.siteToken);
    } finally {
      logSpy.mockRestore();
    }
  });

  it("generates a random production site token for a fresh SQLite database", async () => {
    const dir = mkdtempSync(join(tmpdir(), "janua-first-run-sqlite-"));
    const db = openDatabase(join(dir, "janua.db"));
    const settingsDao = createSettingsDao(db);
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);

    try {
      const result = await runFirstRunSetup(
        createSiteService({
          settingsDao,
          knowledgeService: createDemoKnowledgeService(),
          config: testConfig({ NODE_ENV: "production" }),
        }),
        {
          publicBaseUrl: "https://janua.example",
          llmProvider: "fake",
        },
      );

      expect(result.siteToken).not.toBe("dev-site-token");
      expect(settingsDao.get("site_token")).toBe(result.siteToken);
    } finally {
      logSpy.mockRestore();
      closeDatabase(db);
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("serves admin and widget assets after build", async () => {
    const db = openDatabase(":memory:");
    createSettingsDao(db).set("site_token", "real-demo-token");
    const { app } = createTestApp({ db });

    const admin = await app.request("/admin");
    const demo = await app.request("/demo");
    const widget = await app.request("/widget.js");
    const widgetAlias = await app.request("/api/widget.js");

    expect(admin.status).toBe(200);
    expect(await admin.text()).toContain("Janua Admin");
    expect(demo.status).toBe(200);
    const demoHtml = await demo.text();
    expect(demoHtml).toContain("Welcome to Janua Spa");
    expect(demoHtml).toContain('<a href="/admin/knowledge">Open Business Knowledge</a>');
    expect(demoHtml).toContain("in Admin and fill in your business info");
    expect(demoHtml).toContain("use the AI chat in the bottom-right corner");
    expect(demoHtml).toContain("go back to Admin to check the captured lead");
    expect(demoHtml).toContain('data-token="real-demo-token"');
    expect(demoHtml).not.toContain('data-token="dev-site-token"');
    expect(widget.status).toBe(200);
    expect(await widget.text()).toContain("JanuaWidget");
    expect(widgetAlias.status).toBe(200);
    expect(await widgetAlias.text()).toContain("JanuaWidget");
  });
});
