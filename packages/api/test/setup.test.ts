import type { Hono } from "hono";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { openDatabase } from "../src/db/database.js";
import { DEMO_BUSINESS_INFO } from "../src/knowledge/knowledge-types.js";
import { submitLead } from "./lead-fixtures.js";
import { adminHeaders, createTestApp } from "./test-app.js";

const PATH = "/api/admin/setup-status";
const SHOP = "https://shop.example";
const env = { JANUA_ALLOWED_ORIGINS: `http://localhost:3000,${SHOP}`, JANUA_PUBLIC_BASE_URL: "https://chat.example" };

const send = (app: Hono, method: string, path: string, body?: unknown) =>
  app.request(path, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: adminHeaders() });
const read = async (app: Hono) => (await send(app, "GET", PATH)).json();
const loadWidget = (app: Hono, headers: Record<string, string> = {}, token = "dev-site-token") =>
  app.request(`/api/widget-config?siteToken=${token}`, { headers });

const ownInfo = {
  businessName: "Harbor Dental",
  phone: "",
  email: "",
  address: "9 Pier Road",
  storeHours: "",
  services: "Checkups and cleaning.",
  customFields: {},
};

describe("the first steps", () => {
  it("are all open on a new installation", async () => {
    const { app } = createTestApp({ env });

    expect(await read(app)).toEqual({
      isDismissed: false,
      usesDefaultCredentials: true,
      hasOwnBusinessInfo: false,
      hasOwnKnowledge: false,
      hasLead: false,
      widgetOrigin: null,
      allowedOrigins: ["http://localhost:3000", SHOP],
      hasNotifications: false,
    });
  });

  it("are for the merchant only", async () => {
    const { app } = createTestApp();

    expect((await app.request(PATH)).status).toBe(401);
  });

  it("know when the password was changed", async () => {
    const { app } = createTestApp({ env: { ...env, JANUA_ADMIN_PASSWORD: "a-long-password-of-my-own" } });

    expect(await read(app)).toMatchObject({ usesDefaultCredentials: false });
  });

  it("count business info of one's own", async () => {
    const { app } = createTestApp();
    await send(app, "PUT", "/api/admin/business-info", ownInfo);

    expect(await read(app)).toMatchObject({ hasOwnBusinessInfo: true });
  });

  it.each(["businessName", "phone", "email", "address", "storeHours", "services"] as const)(
    "does not count business info that still has a detail of the demo: %s",
    async (field) => {
      const { app } = createTestApp();
      const saved = await send(app, "PUT", "/api/admin/business-info", {
        ...ownInfo,
        [field]: DEMO_BUSINESS_INFO[field],
      });
      expect(saved.status).toBe(200);

      expect(await read(app)).toMatchObject({ hasOwnBusinessInfo: false });
    },
  );

  it("count an FAQ or a source, but not the demo FAQ", async () => {
    const { app } = createTestApp();
    const faq = { question: "Do you take walk-ins?", answer: "Yes.", tags: [] };
    const { qaPair } = await (await send(app, "POST", "/api/admin/knowledge", faq)).json();
    expect(await read(app)).toMatchObject({ hasOwnKnowledge: true });

    await send(app, "DELETE", `/api/admin/knowledge/${qaPair.id}`);
    expect(await read(app)).toMatchObject({ hasOwnKnowledge: false });

    await send(app, "POST", "/api/admin/knowledge-sources", {
      type: "text",
      name: "Prices",
      text: "A cleaning is $90.",
    });
    expect(await read(app)).toMatchObject({ hasOwnKnowledge: true });
  });

  it("do not count a website that has not been read yet", async () => {
    const { app } = createTestApp();
    await send(app, "POST", "/api/admin/knowledge-sources", { type: "website", url: "https://shop.example" });

    expect(await read(app)).toMatchObject({ hasOwnKnowledge: false });
  });

  it("remembers the test lead after it was deleted", async () => {
    const { app } = createTestApp();
    const { leadId } = await submitLead(app, { conversationId: "conv_1", name: "Ada", message: "Call me" });
    await send(app, "DELETE", `/api/admin/leads/${leadId}`);

    expect(await read(app)).toMatchObject({ hasLead: true });
  });

  it("know of a lead from before leads were counted", async () => {
    const { app, db } = createTestApp();
    await submitLead(app, { conversationId: "conv_1", name: "Ada", message: "Call me" });
    db.$client.exec("DELETE FROM daily_counts");

    expect(await read(app)).toMatchObject({ hasLead: true });
  });

  it("know when an address for leads is set", async () => {
    const { app } = createTestApp({ webhookUrl: "https://hooks.example/lead" });

    const text = await (await send(app, "GET", PATH)).text();
    expect(JSON.parse(text)).toMatchObject({ hasNotifications: true });
    expect(text).not.toContain("hooks.example");
  });

  it("are hidden on the server, also after a restart, and can be shown again", async () => {
    const db = openDatabase(":memory:");
    const answer = await send(createTestApp({ db }).app, "PUT", PATH, { isDismissed: true });
    expect(await answer.json()).toMatchObject({ isDismissed: true });

    const { app } = createTestApp({ db });
    expect(await read(app)).toMatchObject({ isDismissed: true });
    await send(app, "PUT", PATH, { isDismissed: false });
    expect(await read(app)).toMatchObject({ isDismissed: false });
  });

  it.each([{}, { isDismissed: "yes" }])("refuse a body without a valid isDismissed: %j", async (body) => {
    const { app } = createTestApp();

    expect((await send(app, "PUT", PATH, body)).status).toBe(400);
    expect(await read(app)).toMatchObject({ isDismissed: false });
  });
});

describe("the widget on the website", () => {
  it("is noticed at its first request from an allowed address, which stays", async () => {
    const { app } = createTestApp({ env: { ...env, JANUA_ALLOWED_ORIGINS: `${SHOP},https://other.example` } });
    await loadWidget(app, { Origin: SHOP });
    await loadWidget(app, { Origin: "https://other.example" });

    expect(await read(app)).toMatchObject({ widgetOrigin: SHOP });
  });

  it.each([
    ["the demo page, which sends no origin", {}],
    ["Janua's own address", { Origin: "http://localhost" }],
    ["Janua's public address, behind a proxy", { Origin: "https://chat.example" }],
    ["an address that is not allowed", { Origin: "https://refused.example" }],
    ["a file", { Origin: "null" }],
    ["nonsense", { Origin: "not an origin" }],
  ])("does not take the demo page or a refused address for the website: %s", async (_case, headers) => {
    const { app } = createTestApp({
      env: { ...env, JANUA_ALLOWED_ORIGINS: "http://localhost,https://chat.example,https://shop.example" },
    });
    expect((await loadWidget(app, headers as Record<string, string>)).status).toBe(200);

    expect(await read(app)).toMatchObject({ widgetOrigin: null });
  });

  it("is written once, whatever comes later", async () => {
    const { app, db } = createTestApp({ env });
    await loadWidget(app, { Origin: SHOP });
    db.$client.exec("CREATE TRIGGER refuse BEFORE UPDATE ON settings BEGIN SELECT RAISE(ABORT, 'written again'); END");
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    onTestFinished(() => errorLog.mockRestore());
    await loadWidget(app, { Origin: SHOP });

    expect(errorLog).not.toHaveBeenCalled();
    const rows = db.$client.prepare("SELECT value FROM settings WHERE key = 'widget.first_seen'").pluck().all();
    expect(rows.map((row) => JSON.parse(String(row)))).toEqual([
      { origin: SHOP, at: expect.stringMatching(/^\d{4}-\d\d-\d\dT/) },
    ]);
  });

  it("is noticed again when the stored value cannot be read", async () => {
    const { app, db } = createTestApp({ env });
    db.$client.exec("INSERT INTO settings VALUES ('widget.first_seen', 'broken')");
    expect(await read(app)).toMatchObject({ widgetOrigin: null });

    await loadWidget(app, { Origin: SHOP });
    expect(await read(app)).toMatchObject({ widgetOrigin: SHOP });
  });

  it.each(["null", "file://", "https://shop.example/private?name=ada", "not an origin"])(
    "does not count %s when every address is allowed",
    async (Origin) => {
      const { app } = createTestApp({ env: { JANUA_ALLOWED_ORIGINS: "*" } });
      await loadWidget(app, { Origin });

      expect(await read(app)).toMatchObject({ widgetOrigin: null });
    },
  );

  it("is not noticed with a wrong site token", async () => {
    const { app } = createTestApp({ env });
    expect((await loadWidget(app, { Origin: SHOP }, "wrong")).status).toBe(401);

    expect(await read(app)).toMatchObject({ widgetOrigin: null });
  });

  it("gets its configuration also when the note cannot be written", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    onTestFinished(() => errorLog.mockRestore());
    const { app, db } = createTestApp({ env });
    db.$client.exec("CREATE TRIGGER refuse BEFORE INSERT ON settings BEGIN SELECT RAISE(ABORT, 'disk full'); END");

    expect((await loadWidget(app, { Origin: SHOP })).status).toBe(200);
    expect(errorLog.mock.calls.flat().join()).toContain("widget_seen.failed");
  });
});
