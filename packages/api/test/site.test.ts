import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import type { Hono } from "hono";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import packageJson from "../package.json" with { type: "json" };
import { closeDatabase, openDatabase } from "../src/db/database.js";
import { runFirstRunSetup } from "../src/site/first-run-service.js";
import { createSettingsDao } from "../src/site/settings-dao.js";
import { createSiteService } from "../src/site/site-service.js";
import { DEFAULT_WIDGET_CONFIG } from "../../widget/src/widget-settings.js";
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

  it.each([
    ["a build from source", {}, false],
    ["a published image", { JANUA_RELEASE: "true" }, true],
  ])("tells the Admin the version of %s", async (_case, env, isRelease) => {
    const { app } = createTestApp({ env });

    const response = await app.request("/api/admin/settings", { headers: adminHeaders() });

    expect((await response.json()).settings.runtime).toMatchObject({ version: packageJson.version, isRelease });
  });

  it("does not tell the version to those who are not signed in", async () => {
    const { app } = createTestApp();

    expect(await (await app.request("/health")).json()).toEqual({ ok: true });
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
          version: "1.2.3",
          isRelease: true,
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
        version: "1.2.3",
        isRelease: true,
        usingDefaultCredentials: inUse,
      });
      const lines = logSpy.mock.calls.map(([line]) => String(line));

      expect(lines.filter((line) => line.startsWith("WARNING: "))).toHaveLength(inUse ? 1 : 0);
    } finally {
      logSpy.mockRestore();
    }
  });

  it.each([
    [true, "Janua 1.2.3 is ready."],
    [false, "Janua 1.2.3 (built from source) is ready."],
  ])("names the version at the start when isRelease is %s", async (isRelease, line) => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    onTestFinished(() => log.mockRestore());
    const siteService = createSiteService({
      settingsDao: createSettingsDao(openDatabase(":memory:")),
      knowledgeService: createDemoKnowledgeService(),
      config: testConfig(),
    });
    const options = { publicBaseUrl: "https://janua.example", llmProvider: "fake" };
    await runFirstRunSetup(siteService, { ...options, version: "1.2.3", isRelease });

    expect(log.mock.calls.flat()).toContain(line);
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
          version: "1.2.3",
          isRelease: true,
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
          version: "1.2.3",
          isRelease: true,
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
    expect(demoHtml).toContain("use the AI chat in the corner of the page");
    expect(demoHtml).toContain("go back to Admin to check the captured lead");
    expect(demoHtml).toContain('data-token="real-demo-token"');
    expect(demoHtml).not.toContain('data-token="dev-site-token"');
    expect(widget.status).toBe(200);
    expect(await widget.text()).toContain("JanuaWidget");
    expect(widgetAlias.status).toBe(200);
    expect(await widgetAlias.text()).toContain("JanuaWidget");
  });
});

describe("Widget preview page", () => {
  it("loads the widget as a preview, without a token or an inline script", async () => {
    const response = await createTestApp().app.request("/widget-preview");
    const html = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/html");
    expect(html.match(/<script[^]*?<\/script>/g)).toEqual(['<script src="/api/widget.js" data-preview></script>']);
    expect(html).not.toContain("token");
  });
});

describe("Widget settings", () => {
  const DEFAULTS = {
    color: "#232B3B",
    position: "bottom-right",
    darkMode: "auto",
    greeting: "Hi! How can I help today?",
    suggestedQuestions: [],
    leadForm: {
      email: { enabled: true, required: false },
      phone: { enabled: true, required: false },
      company: { enabled: false, required: false },
    },
    showBranding: true,
    showSources: true,
  };
  const CHANGED = {
    color: "#aaBB00",
    position: "bottom-left",
    darkMode: "dark",
    greeting: "Welcome!",
    suggestedQuestions: ["What are your prices?", "Are you open today?"],
    leadForm: {
      email: { enabled: false, required: false },
      phone: { enabled: true, required: true },
      company: { enabled: true, required: false },
    },
    showBranding: false,
    showSources: false,
  };

  async function readSettings(app: Hono) {
    const response = await app.request("/api/admin/widget-settings", { headers: adminHeaders() });
    expect(response.status).toBe(200);
    return (await response.json()).settings;
  }

  function saveSettings(app: Hono, settings: unknown) {
    return app.request("/api/admin/widget-settings", {
      method: "PUT",
      body: JSON.stringify(settings),
      headers: adminHeaders(),
    });
  }

  async function readPublicConfig(app: Hono) {
    const response = await app.request("/api/widget-config?siteToken=dev-site-token");
    expect(response.status).toBe(200);
    return response.json();
  }

  function createAppWithStoredSettings(value: string) {
    const db = openDatabase(":memory:");
    createSettingsDao(db).set("widget.settings", value);
    const logSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    onTestFinished(() => logSpy.mockRestore());
    return { app: createTestApp({ db }).app, logSpy };
  }

  it("has defaults while nothing is saved", async () => {
    const { app } = createTestApp();

    expect(await readSettings(app)).toEqual(DEFAULTS);
    expect(await readPublicConfig(app)).toEqual({
      ...DEFAULTS,
      siteName: "Chat with us",
      leadForm: {
        name: { enabled: true, required: true, label: "Name", placeholder: "Your name" },
        email: { enabled: true, required: false, label: "Email", placeholder: "you@example.com" },
        phone: { enabled: true, required: false, label: "Phone", placeholder: "Phone number" },
        company: { enabled: false, required: false, label: "Company", placeholder: "Company name" },
      },
    });
  });

  it("has the same defaults as the widget, which shows its own until it has the server's", async () => {
    expect(DEFAULT_WIDGET_CONFIG).toEqual(await readPublicConfig(createTestApp().app));
  });

  it("tells the Admin the title that visitors see", async () => {
    const { app, services } = createTestApp();
    const read = async () => (await app.request("/api/admin/widget-settings", { headers: adminHeaders() })).json();
    // The demo business is not the merchant's.
    expect(await read()).toEqual({ settings: DEFAULTS, siteName: "Chat with us" });

    services.knowledgeService.setBusinessInfo({
      ...services.knowledgeService.getBusinessInfo(),
      businessName: "Harbor Dental",
    });

    expect(await read()).toEqual({ settings: DEFAULTS, siteName: "Harbor Dental" });
    expect(await (await saveSettings(app, CHANGED)).json()).toEqual({ settings: CHANGED, siteName: "Harbor Dental" });
    expect((await readPublicConfig(app)).siteName).toBe("Harbor Dental");
  });

  it("returns what was saved to the Admin and to the widget", async () => {
    const { app } = createTestApp();

    const saved = await saveSettings(app, CHANGED);

    expect(saved.status).toBe(200);
    expect((await saved.json()).settings).toEqual(CHANGED);
    expect(await readSettings(app)).toEqual(CHANGED);
    expect(await readPublicConfig(app)).toMatchObject({
      ...CHANGED,
      leadForm: {
        name: { enabled: true, required: true },
        email: { enabled: false, required: false, label: "Email" },
        phone: { enabled: true, required: true, label: "Phone" },
        company: { enabled: true, required: false, label: "Company" },
      },
    });
  });

  it("trims the greeting and the suggested questions", async () => {
    const { app } = createTestApp();

    await saveSettings(app, {
      ...DEFAULTS,
      greeting: `  ${"a".repeat(300)}  `,
      suggestedQuestions: [`  ${"q".repeat(80)}  `],
    });

    expect(await readSettings(app)).toMatchObject({
      greeting: "a".repeat(300),
      suggestedQuestions: ["q".repeat(80)],
    });
  });

  const off = { enabled: false, required: false };
  it.each<[string, Record<string, unknown>, string]>([
    ["a colour that is not one", { color: "red" }, "color"],
    ["a short colour", { color: "#fff" }, "color"],
    ["an unknown position", { position: "top-left" }, "position"],
    ["an unknown theme", { darkMode: "blue" }, "darkMode"],
    ["a blank greeting", { greeting: "   " }, "greeting"],
    ["a greeting of 301 characters", { greeting: "a".repeat(301) }, "greeting"],
    ["five questions", { suggestedQuestions: ["1", "2", "3", "4", "5"] }, "suggestedQuestions"],
    ["a blank question", { suggestedQuestions: [" "] }, "suggestedQuestions.0"],
    ["a question of 81 characters", { suggestedQuestions: ["q".repeat(81)] }, "suggestedQuestions.0"],
    ["duplicate questions", { suggestedQuestions: ["Prices?", " Prices? "] }, "suggestedQuestions"],
    ["questions that differ only in case", { suggestedQuestions: ["Prices?", "prices?"] }, "suggestedQuestions"],
    ["email and phone both off", { leadForm: { email: off, phone: off, company: off } }, "leadForm"],
    [
      "a field that is required but off",
      { leadForm: { ...DEFAULTS.leadForm, company: { enabled: false, required: true } } },
      "leadForm.company.required",
    ],
  ])("refuses %s", async (_case, change, field) => {
    const { app } = createTestApp();

    const response = await saveSettings(app, { ...DEFAULTS, ...change });
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.error).toMatchObject({ code: "REQUEST_INVALID", message: expect.stringContaining(`${field}:`) });
    expect(await readSettings(app)).toEqual(DEFAULTS);
  });

  it("needs a session to read or save", async () => {
    const { app } = createTestApp();

    const read = await app.request("/api/admin/widget-settings");
    const save = await app.request("/api/admin/widget-settings", {
      method: "PUT",
      body: JSON.stringify(CHANGED),
      headers: { "Content-Type": "application/json" },
    });

    expect(read.status).toBe(401);
    expect(save.status).toBe(401);
    expect(await readSettings(app)).toEqual(DEFAULTS);
  });

  it("logs a stored value that cannot be read at startup, before any request", () => {
    const { logSpy } = createAppWithStoredSettings("{not json");

    expect(logSpy).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(logSpy.mock.calls[0]?.[0]))).toEqual({
      ts: expect.any(String),
      level: "error",
      event: "widget_settings.invalid",
      errorType: "SyntaxError",
    });
  });

  it("uses the defaults for a stored value that is not JSON, and logs it once", async () => {
    const { app, logSpy } = createAppWithStoredSettings("{not json");

    expect(await readSettings(app)).toEqual(DEFAULTS);
    expect(await readPublicConfig(app)).toMatchObject({ color: "#232B3B" });
    expect(logSpy).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(logSpy.mock.calls[0]?.[0]))).toMatchObject({ event: "widget_settings.invalid" });
  });

  it("replaces only the bad fields of a stored value", async () => {
    const stored = {
      ...CHANGED,
      color: "url(javascript:alert(1))",
      greeting: "a".repeat(10_000),
      leadForm: { ...CHANGED.leadForm, company: "yes" },
    };
    const { app, logSpy } = createAppWithStoredSettings(JSON.stringify(stored));

    expect(await readSettings(app)).toEqual({
      ...CHANGED,
      color: DEFAULTS.color,
      greeting: DEFAULTS.greeting,
      leadForm: { ...CHANGED.leadForm, company: DEFAULTS.leadForm.company },
    });
    await readPublicConfig(app);
    expect(logSpy).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(logSpy.mock.calls[0]?.[0])).fields).toEqual(["color", "greeting", "leadForm.company"]);
  });

  it("uses the default lead form when the stored fields break a rule together", async () => {
    const stored = { ...CHANGED, leadForm: { email: off, phone: off, company: off } };
    const { app } = createAppWithStoredSettings(JSON.stringify(stored));

    expect(await readSettings(app)).toEqual({ ...CHANGED, leadForm: DEFAULTS.leadForm });
  });

  it.each<[string, Record<string, unknown>, Record<string, unknown>, string[]]>([
    [
      "questions that are not a list",
      { suggestedQuestions: "x" },
      { suggestedQuestions: DEFAULTS.suggestedQuestions },
      ["suggestedQuestions"],
    ],
    [
      "no lead form",
      { leadForm: null },
      { leadForm: DEFAULTS.leadForm },
      ["leadForm.email", "leadForm.phone", "leadForm.company"],
    ],
    [
      "a lead field that is required but off",
      { leadForm: { ...CHANGED.leadForm, email: { enabled: false, required: true } } },
      { leadForm: { ...CHANGED.leadForm, email: DEFAULTS.leadForm.email } },
      ["leadForm.email"],
    ],
  ])("keeps the rest of a stored value with %s", async (_case, change, replaced, fields) => {
    const { app, logSpy } = createAppWithStoredSettings(JSON.stringify({ ...CHANGED, ...change }));

    expect(await readSettings(app)).toEqual({ ...CHANGED, ...replaced });
    expect(JSON.parse(String(logSpy.mock.calls[0]?.[0])).fields).toEqual(fields);
  });

  it.each(["null", "[]", '"text"'])("uses the defaults for a stored value of %s", async (value) => {
    const { app } = createAppWithStoredSettings(value);

    expect(await readSettings(app)).toEqual(DEFAULTS);
  });
});

describe("Admin files", () => {
  const PAGE = '<!doctype html><div id="app"></div>';

  /** An app whose Admin build is in a temporary directory, next to a file that must never be served. */
  function createAppWithAdminBuild(): { app: Hono; root: string; buildDir: string } {
    const root = mkdtempSync(join(tmpdir(), "janua-admin-build-"));
    onTestFinished(() => rmSync(root, { recursive: true, force: true }));
    const buildDir = join(root, "packages/admin/dist");
    mkdirSync(join(buildDir, "images"), { recursive: true });
    writeFileSync(join(root, "package.json"), '{"secret":true}');
    writeFileSync(join(buildDir, "index.html"), PAGE);
    writeFileSync(join(buildDir, "admin.js"), "start();");
    writeFileSync(join(buildDir, "admin-0a1b2c3d.js"), "chunk();");
    writeFileSync(join(buildDir, "admin-4e5f6a7b.css"), "body{}");
    writeFileSync(join(buildDir, "admin-settings.js"), "settings();");
    writeFileSync(join(buildDir, "images/logo.png"), Buffer.from([0x89, 0x50, 0xff, 0x00]));
    writeFileSync(join(buildDir, "build.tsbuildinfo"), "{}");
    return { app: createTestApp({ config: { staticDirs: { admin: buildDir } } }).app, root, buildDir };
  }

  /** Sends the path exactly as written. `fetch` and `app.request` would resolve its dot segments first. */
  async function requestRawPath(app: Hono, path: string): Promise<{ status: number; body: string }> {
    const server = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" });
    onTestFinished(() => void server.close());
    if (!server.listening) await new Promise((resolve) => server.once("listening", resolve));
    const { port } = server.address() as AddressInfo;
    return new Promise((resolve, reject) => {
      httpRequest({ host: "127.0.0.1", port, path, agent: false }, (response) => {
        let body = "";
        response.setEncoding("utf8");
        response.on("data", (chunk: string) => (body += chunk));
        response.on("end", () => resolve({ status: response.statusCode ?? 0, body }));
      })
        .on("error", reject)
        .end();
    });
  }

  it.each([
    ["admin.js", "text/javascript", "start();"],
    ["admin-0a1b2c3d.js", "text/javascript", "chunk();"],
    ["admin-4e5f6a7b.css", "text/css", "body{}"],
  ])("serves %s as %s", async (name, contentType, body) => {
    const response = await createAppWithAdminBuild().app.request(`/admin/${name}`);

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain(contentType);
    expect(await response.text()).toBe(body);
  });

  it("serves binary files unchanged, also from a subfolder", async () => {
    const response = await createAppWithAdminBuild().app.request("/admin/images/logo.png");

    expect(response.headers.get("content-type")).toBe("image/png");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([0x89, 0x50, 0xff, 0x00]));
  });

  it.each([
    ["/admin/admin-0a1b2c3d.js", "public, max-age=31536000, immutable"],
    ["/admin/admin-4e5f6a7b.css", "public, max-age=31536000, immutable"],
    ["/admin/admin.js", "no-store"],
    // Eight characters after a dash, but a word and not a hash.
    ["/admin/admin-settings.js", "no-store"],
    ["/admin", "no-store"],
    ["/admin/index.html", "no-store"],
    ["/admin/knowledge", "no-store"],
  ])("sends %s with Cache-Control: %s", async (path, cacheControl) => {
    const response = await createAppWithAdminBuild().app.request(path);

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe(cacheControl);
  });

  it.each(["/admin", "/admin/", "/admin/knowledge", "/admin/no-such-page", "/admin/images"])(
    "answers %s with the Admin page",
    async (path) => {
      const response = await createAppWithAdminBuild().app.request(path);

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toContain("text/html");
      expect(await response.text()).toBe(PAGE);
    },
  );

  it.each(["/admin/missing.css", "/admin/admin-ffffffff.js", "/admin/build.tsbuildinfo"])(
    "answers %s with 404 rather than a page the browser cannot use",
    async (path) => {
      const response = await createAppWithAdminBuild().app.request(path);

      expect(response.status).toBe(404);
      expect((await response.json()).error.code).toBe("NOT_FOUND");
    },
  );

  it.each([
    "/admin/../../../package.json",
    "/admin/%2e%2e/%2e%2e/package.json",
    "/admin/%2e%2e/%2e%2e/%2e%2e/package.json",
    "/admin/..%2f..%2fpackage.json",
    "/admin/..%2f..%2f..%2fpackage.json",
    "/admin/images/..%2f..%2f..%2f..%2fpackage.json",
    "/admin/%252e%252e%252f%252e%252e%252f%252e%252e%252fpackage.json",
    "/admin/..%5c..%5c..%5cpackage.json",
    "/admin/admin.js%00.css",
    "/admin/%E0%A4%A.js",
  ])("does not serve anything for %s", async (path) => {
    const { status, body } = await requestRawPath(createAppWithAdminBuild().app, path);

    // 400 when the HTTP server refuses the path before the app sees it.
    expect(status).toBeOneOf([400, 404]);
    expect(body).not.toContain("secret");
  });

  it("does not serve an absolute path", async () => {
    const { app, root } = createAppWithAdminBuild();
    const file = join(root, "package.json");

    for (const path of [`/admin/${file}`, `/admin/${encodeURIComponent(file)}`]) {
      expect((await requestRawPath(app, path)).status).toBe(404);
    }
  });

  it.each([
    ["a name longer than the file system allows", `/admin/${"a".repeat(300)}.js`],
    ["a path longer than the file system allows", `/admin/${"a/".repeat(3_000)}b.js`],
    ["a file used as a folder", "/admin/admin.js/admin.js"],
  ])("answers %s with 404", async (_case, path) => {
    expect((await createAppWithAdminBuild().app.request(path)).status).toBe(404);
  });

  it("answers a link that points to itself with 404", async () => {
    const { app, buildDir } = createAppWithAdminBuild();
    symlinkSync(join(buildDir, "loop.js"), join(buildDir, "loop.js"));

    expect((await app.request("/admin/loop.js")).status).toBe(404);
  });

  // The root user may read every file.
  it.skipIf(process.getuid?.() === 0)("answers a file it may not read with 404", async () => {
    const { app, buildDir } = createAppWithAdminBuild();
    chmodSync(join(buildDir, "admin.js"), 0o000);

    expect((await app.request("/admin/admin.js")).status).toBe(404);
  });

  it("does not follow links out of the build directory", async () => {
    const { app, root, buildDir } = createAppWithAdminBuild();
    symlinkSync(join(root, "package.json"), join(buildDir, "linked.json"));
    symlinkSync(root, join(buildDir, "linked"));

    expect((await app.request("/admin/linked.json")).status).toBe(404);
    expect((await app.request("/admin/linked/package.json")).status).toBe(404);
  });
});
