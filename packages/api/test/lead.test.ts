import http from "node:http";
import { setImmediate as nextTurn } from "node:timers/promises";
import type { Hono } from "hono";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { WebhookResponseError } from "../src/clients/webhook/webhook-client.js";
import { createConversationDao } from "../src/conversation/conversation-dao.js";
import { closeDatabase, openDatabase, type Database } from "../src/db/database.js";
import { createLeadDao } from "../src/lead/lead-dao.js";
import type { LeadFormRules, LeadNotifier, LeadRecord } from "../src/lead/lead-types.js";
import { listen } from "./public-network.js";
import { adminHeaders, createTestApp } from "./test-app.js";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Lead API", () => {
  it("captures leads", async () => {
    const { app } = createTestApp();
    const response = await app.request("/api/lead", {
      method: "POST",
      body: JSON.stringify({
        conversationId: "conv_api_3",
        visitorId: "visitor_api_3",
        siteToken: "dev-site-token",
        name: "Ada",
        email: "ada@example.com",
        message: "Please contact me",
      }),
      headers: { "Content-Type": "application/json" },
    });

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toEqual({ success: true, leadId: expect.any(String) });
  });

  describe("with the merchant's lead form", () => {
    function createAppWithForm(rules: Partial<LeadFormRules>) {
      const { app, services, db } = createTestApp();
      const settings = services.siteService.getWidgetSettings();
      services.siteService.saveWidgetSettings({ ...settings, leadForm: { ...settings.leadForm, ...rules } });
      return { app, db };
    }

    function submit(app: Hono, fields: Record<string, string>) {
      return app.request("/api/lead", {
        method: "POST",
        body: JSON.stringify({
          conversationId: "conv_form",
          visitorId: "visitor_form",
          siteToken: "dev-site-token",
          name: "Ada",
          message: "Please contact me",
          ...fields,
        }),
        headers: { "Content-Type": "application/json" },
      });
    }

    const required = { enabled: true, required: true };

    it.each<[keyof LeadFormRules, string, Record<string, string>]>([
      ["phone", "Phone", {}],
      ["phone", "Phone", { phone: "   " }],
      ["email", "Email", { email: "" }],
      ["company", "Company", {}],
    ])("refuses a lead without the required %s", async (key, label, fields) => {
      const { app, db } = createAppWithForm({ [key]: required });

      const response = await submit(app, fields);
      const body = await response.json();

      expect(response.status).toBe(400);
      expect(body.error).toEqual({ code: "REQUEST_INVALID", message: `${label} is required` });
      expect(createLeadDao(db).list()).toEqual([]);
      expect(createConversationDao(db).get("conv_form")).toBeUndefined();
    });

    it("accepts a lead that has the required field", async () => {
      const { app, db } = createAppWithForm({ phone: required });

      const response = await submit(app, { phone: "555-0100" });

      expect(response.status).toBe(201);
      expect(createLeadDao(db).list()).toMatchObject([{ name: "Ada", phone: "555-0100" }]);
    });

    it("does not store a field that is switched off", async () => {
      const { app, db } = createAppWithForm({ email: { enabled: false, required: false } });

      const response = await submit(app, { email: "ada@example.com", phone: "555-0100", company: "Acme" });

      expect(response.status).toBe(201);
      const [lead] = createLeadDao(db).list();
      expect(lead).toMatchObject({ name: "Ada", phone: "555-0100" });
      expect(lead?.email).toBeUndefined();
      expect(lead?.company).toBeUndefined();
    });
  });

  it("records lead form submission in the conversation transcript", async () => {
    const { app } = createTestApp();
    const response = await app.request("/api/lead", {
      method: "POST",
      body: JSON.stringify({
        conversationId: "conv_lead_transcript",
        visitorId: "visitor_lead_transcript",
        siteToken: "dev-site-token",
        name: "Ada",
        email: "ada@example.com",
        message: "Please contact me",
      }),
      headers: { "Content-Type": "application/json" },
    });
    const transcript = await app.request("/api/admin/conversations/conv_lead_transcript/messages", {
      headers: adminHeaders(),
    });
    const body = await transcript.json();

    expect(response.status).toBe(201);
    expect(transcript.status).toBe(200);
    expect(body.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ role: "user", content: "I just submitted the form." }),
        expect.objectContaining({ role: "assistant", content: "We received your form and will contact you soon." }),
      ]),
    );
  });

  it("updates lead status from the admin API", async () => {
    const { app } = createTestApp();
    const captured = await app.request("/api/lead", {
      method: "POST",
      body: JSON.stringify({
        conversationId: "conv_lead_status",
        visitorId: "visitor_lead_status",
        siteToken: "dev-site-token",
        name: "Mina",
        email: "mina@example.com",
        message: "Please contact me",
      }),
      headers: { "Content-Type": "application/json" },
    });
    const capturedBody = await captured.json();

    const updated = await app.request(`/api/admin/leads/${capturedBody.leadId}/status`, {
      method: "PATCH",
      body: JSON.stringify({ status: "contacted" }),
      headers: adminHeaders(),
    });
    const updatedBody = await updated.json();

    expect(updated.status).toBe(200);
    expect(updatedBody.lead.status).toBe("contacted");
  });

  it("paginates admin leads", async () => {
    const { app } = createTestApp();
    for (const index of [1, 2, 3]) {
      await app.request("/api/lead", {
        method: "POST",
        body: JSON.stringify({
          conversationId: `conv_page_${index}`,
          visitorId: `visitor_page_${index}`,
          siteToken: "dev-site-token",
          name: `Lead ${index}`,
          email: `lead-${index}@example.com`,
          message: "Please contact me",
        }),
        headers: { "Content-Type": "application/json" },
      });
    }

    const response = await app.request("/api/admin/leads?page=2&limit=2", { headers: adminHeaders() });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.items).toHaveLength(1);
    expect(body.pagination).toEqual({ page: 2, limit: 2, total: 3 });
  });

  it("sends configured lead webhooks", async () => {
    const delivered: Array<{ url: string; payload: unknown }> = [];
    const { app, db, services } = createTestApp({
      env: { JANUA_LEAD_WEBHOOK_URL: "https://hooks.example/leads" },
      notify: async (url, payload) => {
        delivered.push({ url, payload });
      },
    });

    const response = await app.request("/api/lead", {
      method: "POST",
      body: JSON.stringify({
        conversationId: "conv_webhook_sent",
        visitorId: "visitor_webhook_sent",
        siteToken: "dev-site-token",
        name: "Grace",
        email: "grace@example.com",
        message: "Please follow up",
      }),
      headers: { "Content-Type": "application/json" },
    });
    await services.leadService.whenDeliveriesSettle();

    expect(response.status).toBe(201);
    expect(createLeadDao(db).list()).toMatchObject([{ notificationStatus: "sent" }]);
    expect(delivered).toHaveLength(1);
    expect(delivered[0]).toMatchObject({
      url: "https://hooks.example/leads",
      payload: { lead: { name: "Grace", email: "grace@example.com" } },
    });
  });

  it("uses the startup-configured lead webhook URL", async () => {
    const delivered: Array<{ url: string; payload: unknown }> = [];
    const { app, services } = createTestApp({
      env: { JANUA_LEAD_WEBHOOK_URL: "https://hooks.example/startup-configured" },
      notify: async (url, payload) => {
        delivered.push({ url, payload });
      },
    });

    const response = await app.request("/api/lead", {
      method: "POST",
      body: JSON.stringify({
        conversationId: "conv_webhook_admin",
        visitorId: "visitor_webhook_admin",
        siteToken: "dev-site-token",
        name: "Katherine",
        email: "katherine@example.com",
        message: "Please follow up",
      }),
      headers: { "Content-Type": "application/json" },
    });

    await services.leadService.whenDeliveriesSettle();

    expect(response.status).toBe(201);
    expect(delivered[0]?.url).toBe("https://hooks.example/startup-configured");
  });

  it("sends the lead to a service on this machine when the setting allows that", async () => {
    const received: string[] = [];
    const server = http.createServer(async (request, response) => {
      for await (const chunk of request) received.push(String(chunk));
      response.end();
    });
    onTestFinished(() => void server.close());
    const { app, db, services } = createTestApp({
      env: {
        JANUA_LEAD_WEBHOOK_URL: `http://127.0.0.1:${await listen(server)}/lead`,
        JANUA_LEAD_WEBHOOK_ALLOW_PRIVATE_NETWORK: "true",
      },
    });

    const result = await submitLead(app, { conversationId: "conv_webhook_local", name: "Ada", message: "Call me" });
    await services.leadService.whenDeliveriesSettle();

    expect(createLeadDao(db).list()).toMatchObject([{ notificationStatus: "sent" }]);
    expect(JSON.parse(received.join(""))).toEqual({
      event: "lead.captured",
      occurredAt: expect.any(String),
      lead: {
        id: result.leadId,
        conversationId: "conv_webhook_local",
        name: "Ada",
        message: "Call me",
        source: "janua-widget",
        status: "new",
        notificationStatus: "pending",
        createdAt: expect.any(String),
      },
    });
  });

  it("records and logs failed lead webhook delivery errors", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { app, services } = createTestApp({
      env: { JANUA_LEAD_WEBHOOK_URL: "https://hooks.example/leads" },
      notify: async () => {
        throw new WebhookResponseError(500);
      },
    });

    const response = await app.request("/api/lead", {
      method: "POST",
      body: JSON.stringify({
        conversationId: "conv_webhook_failed",
        visitorId: "visitor_webhook_failed",
        siteToken: "dev-site-token",
        name: "Lin",
        email: "lin@example.com",
        message: "Please follow up",
      }),
      headers: { "Content-Type": "application/json" },
    });
    const body = await response.json();
    await services.leadService.whenDeliveriesSettle();
    const leadsResponse = await app.request("/api/admin/leads", { headers: adminHeaders() });
    const leadsBody = await leadsResponse.json();

    expect(response.status).toBe(201);
    expect(leadsBody.items[0]).toMatchObject({
      notificationStatus: "failed",
      lastNotifyError: "Webhook delivery failed: HTTP 500",
    });
    expect(errorLog).toHaveBeenCalledTimes(1);
    expect(JSON.parse(errorLog.mock.calls[0][0])).toEqual({
      ts: expect.any(String),
      level: "error",
      event: "lead.webhook_failed",
      leadId: body.leadId,
      error: "Webhook delivery failed: HTTP 500",
      errorType: "WebhookResponseError",
      status: 500,
    });
  });

  it("keeps the webhook URL out of the log and the stored lead, whatever the delivery error says", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const url = "https://bob:hunter2@hooks.example/secret-path";
    const { app, db, services } = createTestApp({
      env: { JANUA_LEAD_WEBHOOK_URL: "https://hooks.example/secret-path" },
      notify: async () => {
        const cause = Object.assign(new Error(`connect failed for ${url}`), { code: `failed ${url}` });
        throw new TypeError(`Request cannot be constructed from ${url}`, { cause });
      },
    });
    await submitLead(app, { conversationId: "conv_webhook_secret", name: "Ada", message: "Call me" });
    await services.leadService.whenDeliveriesSettle();

    const [lead] = createLeadDao(db).list();
    expect(errorLog).toHaveBeenCalledTimes(1);
    for (const output of [JSON.stringify(lead), String(errorLog.mock.calls[0][0])]) {
      for (const part of ["hooks.example", "bob", "hunter2", "secret-path"]) expect(output).not.toContain(part);
    }
    expect(lead).toMatchObject({
      notificationStatus: "failed",
      lastNotifyError: "Webhook delivery failed: TypeError",
    });
  });

  it("uses the fixed lead form: name required, phone and email optional", async () => {
    const { app } = createTestApp({
      env: { JANUA_LEAD_WEBHOOK_URL: "https://hooks.example/leads" },
      notify: async () => undefined,
    });

    const missingName = await app.request("/api/lead", {
      method: "POST",
      body: JSON.stringify({
        conversationId: "conv_required_company",
        visitorId: "visitor_required_company",
        siteToken: "dev-site-token",
        message: "Please contact me",
      }),
      headers: { "Content-Type": "application/json" },
    });
    const missingNameBody = await missingName.json();

    expect(missingName.status).toBe(400);
    expect(missingNameBody.error).toMatchObject({ code: "REQUEST_INVALID" });

    const optionalContact = await app.request("/api/lead", {
      method: "POST",
      body: JSON.stringify({
        conversationId: "conv_optional_contact",
        visitorId: "visitor_optional_contact",
        siteToken: "dev-site-token",
        name: "Ada",
        message: "Please contact me",
      }),
      headers: { "Content-Type": "application/json" },
    });

    expect(optionalContact.status).toBe(201);
  });

  it("a second submission for the same conversation updates the lead", async () => {
    const notify = vi.fn<LeadNotifier>(async () => {});
    const { app, db } = createTestApp({ env: { JANUA_LEAD_WEBHOOK_URL: "https://hooks.example.com/x" }, notify });
    const conversationId = "conv_resubmitted";
    const first = await submitLead(app, { conversationId, name: "Ada", email: "ada@example.com", message: "Call me" });
    createLeadDao(db).updateStatus(first.leadId, "contacted");
    const second = await submitLead(app, {
      conversationId,
      name: "Ada L.",
      phone: "+1 555 0100",
      message: "Call me today",
    });

    const leads = createLeadDao(db).list();
    expect(leads).toHaveLength(1);
    expect(leads[0].name).toBe("Ada L.");
    expect(second.leadId).toBe(first.leadId);
    expect(notify).toHaveBeenCalledTimes(2);
    expect(notify.mock.calls[1][1]).toMatchObject({
      lead: {
        id: first.leadId,
        name: "Ada L.",
        email: "ada@example.com",
        phone: "+1 555 0100",
        message: "Call me today",
        status: "contacted",
        createdAt: leads[0].createdAt,
      },
    });
  });

  it("keeps the visitor's site token and id out of the stored lead and the webhook", async () => {
    const notify = vi.fn<LeadNotifier>(async () => {});
    const { app } = createTestApp({ env: { JANUA_LEAD_WEBHOOK_URL: "https://hooks.example.com/x" }, notify });
    await submitLead(app, { conversationId: "conv_private", name: "Ada", message: "Call me" });

    const response = await app.request("/api/admin/leads", { headers: adminHeaders() });
    const [stored] = (await response.json()).items;
    for (const lead of [stored, (notify.mock.calls[0][1] as { lead: LeadRecord }).lead]) {
      expect(lead).toMatchObject({ conversationId: "conv_private", name: "Ada" });
      expect(lead).not.toHaveProperty("siteToken");
      expect(lead).not.toHaveProperty("visitorId");
    }
  });
});

describe("Lead delivery in the background", () => {
  const env = { JANUA_LEAD_WEBHOOK_URL: "https://hooks.example/leads" };
  const form = { conversationId: "conv_background", name: "Ada", message: "Call me" };

  /** A receiver that answers only when the test says so. The deliveries are in the order they started. */
  function holdDeliveries() {
    const deliveries: Array<{ lead: LeadRecord } & PromiseWithResolvers<void>> = [];
    const notify: LeadNotifier = (_url, payload) => {
      const delivery = { ...(payload as { lead: LeadRecord }), ...Promise.withResolvers<void>() };
      deliveries.push(delivery);
      return delivery.promise;
    };
    return { deliveries, notify };
  }

  it("answers the visitor before the delivery ends", async () => {
    const { deliveries, notify } = holdDeliveries();
    const { app, db, services } = createTestApp({ env, notify });

    await submitLead(app, form);
    expect(createLeadDao(db).list()).toMatchObject([{ name: "Ada", notificationStatus: "pending" }]);

    deliveries[0].resolve();
    await services.leadService.whenDeliveriesSettle();
    expect(createLeadDao(db).list()).toMatchObject([{ name: "Ada", notificationStatus: "sent" }]);
  });

  it("sends nothing and leaves nothing pending without a webhook", async () => {
    const notify = vi.fn<LeadNotifier>(async () => {});
    const { app, db } = createTestApp({ notify });

    await submitLead(app, form);

    expect(createLeadDao(db).list()).toMatchObject([{ notificationStatus: "not_configured" }]);
    expect(notify).not.toHaveBeenCalled();
  });

  it("ignores the result when the lead was deleted meanwhile", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { deliveries, notify } = holdDeliveries();
    const { app, db, services } = createTestApp({ env, notify });
    const { leadId } = await submitLead(app, form);

    createLeadDao(db).delete(leadId);
    deliveries[0].resolve();
    await services.leadService.whenDeliveriesSettle();

    expect(createLeadDao(db).list()).toEqual([]);
    expect(errorLog).not.toHaveBeenCalled();
  });

  it("logs a result that cannot be stored", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { deliveries, notify } = holdDeliveries();
    const { app, db, services } = createTestApp({ env, notify });
    const { leadId } = await submitLead(app, form);

    closeDatabase(db);
    deliveries[0].resolve();
    await services.leadService.whenDeliveriesSettle();

    expect(errorLog).toHaveBeenCalledTimes(1);
    expect(JSON.parse(errorLog.mock.calls[0][0])).toMatchObject({ event: "lead.notification_not_saved", leadId });
  });

  it("waits for every delivery in flight, also one that starts meanwhile", async () => {
    const { deliveries, notify } = holdDeliveries();
    const { app, services } = createTestApp({ env, notify });
    await services.leadService.whenDeliveriesSettle();
    await submitLead(app, { ...form, conversationId: "conv_1" });
    await submitLead(app, { ...form, conversationId: "conv_2" });
    let isSettled = false;
    const settled = services.leadService.whenDeliveriesSettle().then(() => (isSettled = true));

    deliveries[0].resolve();
    await submitLead(app, { ...form, conversationId: "conv_3" });
    expect(isSettled).toBe(false);
    deliveries[1].resolve();
    await nextTurn();
    expect(isSettled).toBe(false);

    deliveries[2].resolve();
    await settled;
  });

  it("sends the leads again whose delivery the last run did not finish, and no others", async () => {
    const { deliveries, notify } = holdDeliveries();
    const { db, services } = createTestApp({ env, notify });
    const leadDao = createLeadDao(db);
    for (const notificationStatus of ["pending", "sent", "failed", "not_configured"] as const) {
      leadDao.upsert(leadRecord({ id: notificationStatus, conversationId: null, notificationStatus }));
    }

    services.leadService.resumePendingDeliveries();
    expect(deliveries.map(({ lead }) => lead.id)).toEqual(["pending"]);
    deliveries[0].resolve();
    await services.leadService.whenDeliveriesSettle();

    expect(leadDao.get("pending")?.notificationStatus).toBe("sent");
    expect(leadDao.get("failed")?.notificationStatus).toBe("failed");
  });

  it("gives up the unfinished deliveries when no webhook is configured any more", () => {
    const { db, services } = createTestApp();
    createLeadDao(db).upsert(leadRecord({ conversationId: null, notificationStatus: "pending" }));

    services.leadService.resumePendingDeliveries();

    expect(createLeadDao(db).list()).toMatchObject([{ notificationStatus: "not_configured" }]);
  });

  it("logs a database error when it looks for unfinished deliveries, and does not throw", () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { db, services } = createTestApp({ env });
    closeDatabase(db);

    expect(() => services.leadService.resumePendingDeliveries()).not.toThrow();

    expect(errorLog.mock.calls.join()).toContain("lead.resume_failed");
  });
});

const SECRET = "s3cret-path";
const RECEIVERS = {
  slack: `https://hooks.slack.com/services/${SECRET}`,
  discord: `https://discord.com/api/webhooks/${SECRET}`,
  webhook: `https://hooks.example/${SECRET}`,
};
const KINDS = ["slack", "discord", "webhook"] as const;

/** Answers every request that leaves the server with `status`, and records it. */
function answerWith(status: number) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status }));
}

function sentBody(fetch: ReturnType<typeof answerWith>, call = 0): unknown {
  return JSON.parse(String(fetch.mock.calls[call][1]?.body));
}

function createAppWithReceiver(kind: keyof typeof RECEIVERS) {
  return createTestApp({
    env: { JANUA_LEAD_WEBHOOK_URL: RECEIVERS[kind], JANUA_PUBLIC_BASE_URL: "https://janua.example/" },
  });
}

describe("Lead message in a chat", () => {
  const typed = { name: "@everyone <!channel>", message: "<https://evil.example|Click> [Click](https://evil.example)" };

  it("reaches Slack without a mention or a disguised link", async () => {
    const fetch = answerWith(200);
    const { app, db, services } = createAppWithReceiver("slack");

    await submitLead(app, { conversationId: "conv_slack", ...typed });
    await services.leadService.whenDeliveriesSettle();

    expect(createLeadDao(db).list()).toMatchObject([{ notificationStatus: "sent" }]);
    expect(fetch.mock.calls[0][0]).toBe(RECEIVERS.slack);
    expect(sentBody(fetch)).toEqual({
      text:
        "New lead: @everyone &lt;!channel&gt;\n\n" +
        "Open in Janua: https://janua.example/admin/leads\n\n" +
        "Message:\n&lt;https://evil.example|Click&gt; [Click](https://evil.example)",
      unfurl_links: false,
      unfurl_media: false,
    });
  });

  it("reaches Discord without a mention or a disguised link", async () => {
    const fetch = answerWith(204);
    const { app, db, services } = createAppWithReceiver("discord");

    await submitLead(app, { conversationId: "conv_discord", ...typed });
    await services.leadService.whenDeliveriesSettle();

    expect(createLeadDao(db).list()).toMatchObject([{ notificationStatus: "sent" }]);
    expect(sentBody(fetch)).toEqual({
      content:
        "New lead: @everyone \\<!channel\\>\n\n" +
        "Open in Janua: https://janua.example/admin/leads\n\n" +
        "Message:\n\\<https://evil.example|Click \\> \\[Click\\]\\(https://evil.example)",
      allowed_mentions: { parse: [] },
      flags: 4,
    });
  });
});

describe("Admin lead notifications", () => {
  async function request(app: Hono, path: string, method = "GET") {
    const response = await app.request(path, { method, headers: adminHeaders() });
    const text = await response.text();
    expect(text).not.toContain(SECRET);
    return { status: response.status, body: JSON.parse(text) };
  }

  const sendTest = (app: Hono) => request(app, "/api/admin/lead-notifications/test", "POST");
  const resend = (app: Hono, id: string) => request(app, `/api/admin/leads/${id}/notify`, "POST");

  it.each(KINDS)("says that leads go to the kind %s, without the address", async (kind) => {
    const { app } = createAppWithReceiver(kind);

    await expect(request(app, "/api/admin/lead-notifications")).resolves.toEqual({ status: 200, body: { kind } });
  });

  it("says that nothing is set up", async () => {
    const { app } = createTestApp();

    await expect(request(app, "/api/admin/lead-notifications")).resolves.toEqual({
      status: 200,
      body: { kind: "none" },
    });
    await expect(sendTest(app)).resolves.toEqual({ status: 200, body: { status: "not_configured" } });
  });

  it.each(KINDS)("sends a test lead to the kind %s and stores nothing", async (kind) => {
    const fetch = answerWith(200);
    const { app, db } = createAppWithReceiver(kind);
    const text =
      "New lead: Test lead\n\nOpen in Janua: https://janua.example/admin/leads\n\nMessage:\nThis is a test from Janua.";

    await expect(sendTest(app)).resolves.toEqual({ status: 200, body: { status: "sent" } });

    expect(fetch).toHaveBeenCalledTimes(1);
    expect(sentBody(fetch)).toMatchObject(
      {
        slack: { text },
        discord: { content: text },
        webhook: {
          event: "lead.captured",
          test: true,
          lead: { name: "Test lead", message: "This is a test from Janua." },
        },
      }[kind],
    );
    expect(createLeadDao(db).list()).toEqual([]);
  });

  it.each(KINDS)("says why a test to the kind %s failed, without the address", async (kind) => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const fetch = answerWith(404);
    const { app } = createAppWithReceiver(kind);

    await expect(sendTest(app)).resolves.toEqual({
      status: 200,
      body: { status: "failed", error: "Webhook delivery failed: HTTP 404" },
    });

    fetch.mockRejectedValue(new TypeError(`fetch failed for ${RECEIVERS[kind]}`));
    await expect(sendTest(app)).resolves.toEqual({
      status: 200,
      body: { status: "failed", error: "Webhook delivery failed: TypeError" },
    });
    expect(errorLog).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(errorLog.mock.calls)).not.toContain(SECRET);
  });

  it.each(KINDS)("sends a lead again to the kind %s and records the result", async (kind) => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const fetch = answerWith(500);
    const { app, db, services } = createTestApp({
      env: { JANUA_LEAD_WEBHOOK_URL: RECEIVERS[kind] },
      requestLogging: true,
    });
    const { leadId } = await submitLead(app, { conversationId: "conv_resend", name: "Ada", message: "Call me" });
    await services.leadService.whenDeliveriesSettle();

    fetch.mockImplementation(async () => new Response(null, { status: 204 }));
    const sent = await resend(app, leadId);
    expect(sent).toMatchObject({ status: 200, body: { lead: { id: leadId, notificationStatus: "sent" } } });
    expect(sent.body.lead).not.toHaveProperty("lastNotifyError");
    expect(createLeadDao(db).list()).toEqual([sent.body.lead]);
    expect(JSON.stringify(sentBody(fetch, 1))).toContain("Ada");
    expect(sentBody(fetch, 1)).not.toHaveProperty("test");

    fetch.mockImplementation(async () => new Response(null, { status: 410 }));
    const failed = await resend(app, leadId);
    expect(failed).toMatchObject({
      status: 200,
      body: { lead: { notificationStatus: "failed", lastNotifyError: "Webhook delivery failed: HTTP 410" } },
    });
    expect(createLeadDao(db).list()).toEqual([failed.body.lead]);
    expect(errorLog).toHaveBeenCalledTimes(2);
    expect(JSON.stringify([errorLog.mock.calls, log.mock.calls])).not.toContain(SECRET);
  });

  it("answers 404 for a lead that does not exist, and sends nothing", async () => {
    const fetch = answerWith(200);
    const { app } = createAppWithReceiver("slack");

    await expect(resend(app, "missing")).resolves.toMatchObject({
      status: 404,
      body: { error: { code: "NOT_FOUND" } },
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("answers 404 when the lead is deleted while it is being sent", async () => {
    const { app, db } = createTestApp({
      env: { JANUA_LEAD_WEBHOOK_URL: RECEIVERS.webhook },
      notify: async () => void createLeadDao(db).delete("lead_gone"),
    });
    createLeadDao(db).upsert(leadRecord({ id: "lead_gone", conversationId: null }));

    await expect(resend(app, "lead_gone")).resolves.toMatchObject({ status: 404 });
  });

  it("answers 409 when no address is configured, and leaves the lead as it is", async () => {
    const { app, db } = createAppWithLeads([{ id: "lead_1", notificationStatus: "failed", lastNotifyError: "Before" }]);

    await expect(resend(app, "lead_1")).resolves.toMatchObject({ status: 409, body: { error: { code: "CONFLICT" } } });
    expect(createLeadDao(db).list()).toMatchObject([{ notificationStatus: "failed", lastNotifyError: "Before" }]);
  });

  it.each([
    ["GET", "/api/admin/lead-notifications"],
    ["POST", "/api/admin/lead-notifications/test"],
    ["POST", "/api/admin/leads/lead_1/notify"],
  ])("requires a session or API key, and the same origin: %s %s", async (method, path) => {
    const fetch = answerWith(200);
    const { app } = createAppWithReceiver("webhook");
    const headers = { ...adminHeaders(), Origin: "https://evil.example" };

    expect((await app.request(path, { method })).status).toBe(401);
    expect((await app.request(path, { method, headers })).status).toBe(403);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("Admin lead list", () => {
  it.each(["new", "contacted", "not_interested"])("shows only the leads with the status %s", async (status) => {
    const { app } = createAppWithLeads([
      { name: "new", status: "new" },
      { name: "contacted", status: "contacted" },
      { name: "not_interested", status: "not_interested" },
    ]);

    await expect(listNames(app, `status=${status}`)).resolves.toEqual([status]);
  });

  it.each([
    ["name", "lOVEL"],
    ["email", "ANALYTICAL"],
    ["phone", "0100"],
    ["company", "engines"],
  ])("finds a lead by part of its %s, whatever the case", async (_field, q) => {
    const { app } = createAppWithLeads([
      { name: "Ada Lovelace", email: "ada@analytical.example", phone: "555-0100", company: "Engines Ltd" },
      { name: "Grace", message: "lovel analytical 0100 engines" },
    ]);

    await expect(listNames(app, `q=${q}`)).resolves.toEqual(["Ada Lovelace"]);
  });

  it.each(["%", "_", "'", '"', "\\"])("searches for %s as a plain character", async (character) => {
    const { app } = createAppWithLeads([{ name: `with ${character} inside` }, { name: "without" }]);

    await expect(listNames(app, `q=${encodeURIComponent(character)}`)).resolves.toEqual([`with ${character} inside`]);
  });

  it.each([
    ["émile", "Émile"],
    ["иван", "ИВАН"],
    ["ΜΑΡΊΑ", "Μαρία"],
    // The letter Σ is ς at the end of a word and σ elsewhere.
    ["ΑΣ", "ΑΣΑΝΑ"],
    ["ασ", "Γιώργας"],
    // An accent can be part of its letter, or a character that follows it.
    ["zo\u00e9", "Zoe\u0301"],
    ["zoe\u0301", "Zo\u00e9"],
  ])("finds %s as %s, whatever the alphabet, in the list and the export", async (q, name) => {
    for (const field of ["name", "email", "phone", "company"]) {
      const { app } = createAppWithLeads([{ name: "Match", [field]: name }, { name: "Grace" }]);
      const query = `q=${encodeURIComponent(q)}`;

      const exported = await app.request(`/api/admin/leads/export?${query}`, { headers: adminHeaders() });

      await expect(listNames(app, query), field).resolves.toHaveLength(1);
      expect((await exported.text()).trimEnd().split("\r\n"), field).toHaveLength(2);
    }
  });

  it("ignores spaces around the search", async () => {
    const { app } = createAppWithLeads([{ name: "Ada" }, { name: "Grace" }]);

    await expect(listNames(app, "q=%20ada%20")).resolves.toEqual(["Ada"]);
  });

  it.each([
    `q=`,
    `q=%20%20`,
    `q=${"a".repeat(101)}`,
    "q=%00",
    "q=a%1Fb",
    "q=a%7F",
    "status=lost",
    "sort=email",
    "order=up",
  ])("refuses %s", async (query) => {
    const { app } = createTestApp();

    const response = await app.request(`/api/admin/leads?${query}`, { headers: adminHeaders() });

    expect(response.status).toBe(400);
  });

  // Oldest first. Upper and lower case are mixed, to show that sorting by name ignores it.
  const unsorted: Partial<LeadRecord>[] = [
    { name: "carol", status: "new" },
    { name: "Alice", status: "not_interested" },
    { name: "bob", status: "contacted" },
    { name: "Dave", status: "new" },
    { name: "erin", status: "contacted" },
  ];

  it.each([
    ["", ["erin", "Dave", "bob", "Alice", "carol"]],
    ["sort=created_at&order=asc", ["carol", "Alice", "bob", "Dave", "erin"]],
    ["sort=name&order=asc", ["Alice", "bob", "carol", "Dave", "erin"]],
    ["sort=name", ["erin", "Dave", "carol", "bob", "Alice"]],
    ["sort=status&order=asc", ["erin", "bob", "Dave", "carol", "Alice"]],
    ["sort=status&order=desc", ["Alice", "Dave", "carol", "erin", "bob"]],
  ])("sorts all leads before it cuts the page: %j", async (query, expected) => {
    const { app } = createAppWithLeads(unsorted);

    const pages = await Promise.all([1, 2, 3].map((page) => listNames(app, `${query}&limit=2&page=${page}`)));

    expect(pages.flat()).toEqual(expected);
  });

  it("sorts names that differ only in case together, whatever the alphabet", async () => {
    const { app } = createAppWithLeads(["émile a", "Zoë", "Émile c", "émile b"].map((name) => ({ name })));

    await expect(listNames(app, "sort=name&order=asc")).resolves.toEqual(["Zoë", "émile a", "émile b", "Émile c"]);
  });

  it("orders leads that tie by id, so that pages never repeat or skip one", async () => {
    const createdAt = "2026-01-01T00:00:00.000Z";
    const { app } = createAppWithLeads(["b", "c", "a"].map((id) => ({ id, name: id, createdAt })));

    for (const sort of ["created_at", "name", "status"]) {
      const pages = await Promise.all([1, 2, 3].map((page) => listNames(app, `sort=${sort}&limit=1&page=${page}`)));

      expect(pages.flat().sort(), sort).toEqual(["a", "b", "c"]);
    }
    await expect(listNames(app, "sort=status")).resolves.toEqual(["a", "b", "c"]);
  });

  it("filters, searches and sorts together, and counts what matches", async () => {
    const { app } = createAppWithLeads([
      { name: "Ada B", status: "new" },
      { name: "Ada C", status: "contacted" },
      { name: "Grace", status: "new" },
      { name: "Ada A", status: "new" },
    ]);
    const query = "status=new&q=ada&sort=name&order=asc&limit=1";

    const response = await app.request(`/api/admin/leads?${query}&page=2`, { headers: adminHeaders() });
    const body = await response.json();

    expect(body.items.map((lead: LeadRecord) => lead.name)).toEqual(["Ada B"]);
    expect(body.pagination).toEqual({ page: 2, limit: 1, total: 2 });
  });

  it.each([9, Number.MAX_SAFE_INTEGER])("answers an empty page beyond the last one: %d", async (page) => {
    const { app } = createAppWithLeads([{ name: "Ada" }]);

    const response = await app.request(`/api/admin/leads?q=ada&page=${page}`, { headers: adminHeaders() });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ items: [], pagination: { page, limit: 20, total: 1 } });
  });
});

describe("Admin lead counts", () => {
  async function counts(app: Hono) {
    const response = await app.request("/api/admin/leads/counts", { headers: adminHeaders() });
    expect(response.status).toBe(200);
    return response.json();
  }

  it("counts zero of each status when there are no leads", async () => {
    const { app } = createTestApp();

    await expect(counts(app)).resolves.toEqual({ new: 0, contacted: 0, notInterested: 0 });
  });

  it("counts the leads of each status", async () => {
    const { app } = createAppWithLeads([
      { status: "new" },
      { status: "new" },
      { status: "new" },
      { status: "contacted" },
      { status: "not_interested" },
      { status: "not_interested" },
    ]);

    await expect(counts(app)).resolves.toEqual({ new: 3, contacted: 1, notInterested: 2 });
  });

  it("requires a session or API key", async () => {
    const { app } = createTestApp();

    expect((await app.request("/api/admin/leads/counts")).status).toBe(401);
  });
});

describe("Admin lead deletion", () => {
  it("deletes the lead and keeps its conversation", async () => {
    const { app, db } = createTestApp();
    const { leadId } = await submitLead(app, { conversationId: "conv_delete", name: "Ada", message: "Call me" });
    await submitLead(app, { conversationId: "conv_keep", name: "Grace", message: "Call me" });

    const response = await app.request(`/api/admin/leads/${leadId}`, { method: "DELETE", headers: adminHeaders() });

    expect(response.status).toBe(204);
    expect(createLeadDao(db).list()).toMatchObject([{ name: "Grace" }]);
    expect(createConversationDao(db).get("conv_delete")).toBeDefined();
  });

  it("answers 404 for a lead that does not exist", async () => {
    const { app } = createTestApp();

    const response = await app.request("/api/admin/leads/missing", { method: "DELETE", headers: adminHeaders() });

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toMatchObject({ error: { code: "NOT_FOUND" } });
  });

  it("requires a session or API key", async () => {
    const { app, db } = createAppWithLeads([{ id: "lead_kept" }]);

    const response = await app.request("/api/admin/leads/lead_kept", { method: "DELETE" });

    expect(response.status).toBe(401);
    expect(createLeadDao(db).list()).toHaveLength(1);
  });
});

describe("Admin lead export", () => {
  async function exportLeads(app: Hono, query = "") {
    const response = await app.request(`/api/admin/leads/export?${query}`, { headers: adminHeaders() });
    expect(response.status).toBe(200);
    return response;
  }

  /** The names in the file, in its order. */
  async function exportedNames(app: Hono, query = "") {
    const text = await (await exportLeads(app, query)).text();
    return text
      .trimEnd()
      .split("\r\n")
      .slice(1)
      .map((line) => line.split('","')[1]);
  }

  it("answers a CSV file named after today", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-03-04T12:00:00.000Z") });
    onTestFinished(() => void vi.useRealTimers());
    const { app } = createTestApp();

    const response = await exportLeads(app);

    expect(response.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
    expect(response.headers.get("Content-Disposition")).toBe('attachment; filename="janua-leads-2026-03-04.csv"');
    // Not response.text(), which drops the byte order mark.
    expect([...new Uint8Array(await response.arrayBuffer()).slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  });

  it("holds every lead, newest first, beyond one page", async () => {
    const names = Array.from({ length: 101 }, (_, index) => `Lead ${index}`);
    const { app } = createAppWithLeads(names.map((name) => ({ name })));

    await expect(exportedNames(app)).resolves.toEqual(names.reverse());
  });

  it("holds what the status and search of the list show", async () => {
    const { app } = createAppWithLeads([
      { name: "Ada", status: "new" },
      { name: "Ada C", status: "contacted" },
      { name: "Grace", status: "new" },
    ]);

    await expect(exportedNames(app, "status=new&q=ADA")).resolves.toEqual(["Ada"]);
  });

  it.each(["status=lost", "q=", "q=%00", "q=a%0Ab"])("refuses %s", async (query) => {
    const { app } = createTestApp();

    const response = await app.request(`/api/admin/leads/export?${query}`, { headers: adminHeaders() });

    expect(response.status).toBe(400);
  });

  it("requires a session or API key", async () => {
    const { app } = createTestApp();

    expect((await app.request("/api/admin/leads/export")).status).toBe(401);
  });
});

describe("LeadDao", () => {
  it("reads only the leads of the page, and counts all that match", () => {
    const { db } = createAppWithLeads(["Ada 1", "Ada 2", "Ada 3", "Grace"].map((name) => ({ name })));

    const page = createLeadDao(db).listPage({ q: "ada" }, { page: 2, limit: 2 });

    expect(page.items.map((lead) => lead.name)).toEqual(["Ada 1"]);
    expect(page.pagination).toEqual({ page: 2, limit: 2, total: 3 });
  });

  it("updates and returns a single SQLite lead status", () => {
    const { db, leadDao } = createDaos("conv_sqlite_status");
    leadDao.upsert(
      leadRecord({ id: "lead_sqlite_status", conversationId: "conv_sqlite_status", email: "ada-status@example.com" }),
    );

    const updated = leadDao.updateStatus("lead_sqlite_status", "contacted");

    expect(updated?.status).toBe("contacted");
    expect(updated?.email).toBe("ada-status@example.com");
    expect(createLeadDao(db).list()[0].status).toBe("contacted");
  });

  it("keeps the status, creation time and contact details that an update leaves out", () => {
    const { leadDao } = createDaos("conv_1");
    const createdAt = new Date(Date.now() - 60_000).toISOString();
    leadDao.upsert(leadRecord({ id: "lead_1", conversationId: "conv_1", email: "ada@example.com", createdAt }));
    leadDao.updateStatus("lead_1", "contacted");

    const result = leadDao.upsert(
      leadRecord({ id: "lead_2", conversationId: "conv_1", email: "", phone: "+1 555 0100", message: "Call today" }),
    );

    expect(result).toMatchObject({ id: "lead_1", isUpdate: true });
    expect(leadDao.list()).toEqual([
      expect.objectContaining({
        id: "lead_1",
        email: "ada@example.com",
        phone: "+1 555 0100",
        message: "Call today",
        status: "contacted",
        createdAt,
      }),
    ]);
  });

  it("moves a lead to a new conversation when the same email returns within 24 hours", () => {
    const { leadDao } = createDaos("conv_1", "conv_2");
    leadDao.upsert(leadRecord({ id: "lead_1", conversationId: "conv_1", email: "ada@example.com" }));

    const result = leadDao.upsert(leadRecord({ id: "lead_2", conversationId: "conv_2", email: "ada@example.com" }));

    expect(result).toMatchObject({ id: "lead_1", isUpdate: true });
    expect(leadDao.list()).toEqual([expect.objectContaining({ id: "lead_1", conversationId: "conv_2" })]);
  });

  it("creates a new lead when the same email returns after 24 hours", () => {
    const { leadDao } = createDaos("conv_1", "conv_2");
    const createdAt = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
    leadDao.upsert(leadRecord({ id: "lead_1", conversationId: "conv_1", email: "ada@example.com", createdAt }));

    const result = leadDao.upsert(leadRecord({ id: "lead_2", conversationId: "conv_2", email: "ada@example.com" }));

    expect(result).toMatchObject({ id: "lead_2", isUpdate: false });
    expect(leadDao.list()).toHaveLength(2);
  });

  it("keeps the lead when its conversation expires", () => {
    const { db, leadDao } = createDaos("conv_1", "conv_2");
    leadDao.upsert(leadRecord({ id: "lead_1", conversationId: "conv_1" }));
    leadDao.upsert(leadRecord({ id: "lead_2", conversationId: "conv_2" }));

    createConversationDao(db).deleteExpired(new Date(Date.now() + 60_000));

    expect(leadDao.list().map((lead) => lead.conversationId)).toEqual([null, null]);
  });
});

/** An app whose leads are these, each a second newer than the one before. */
function createAppWithLeads(records: Partial<LeadRecord>[]): { app: Hono; db: Database } {
  const { app, db } = createTestApp();
  const leadDao = createLeadDao(db);
  records.forEach((fields, index) => {
    const createdAt = new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString();
    leadDao.upsert(leadRecord({ id: `lead_${index}`, conversationId: null, createdAt, ...fields }));
  });
  return { app, db };
}

async function listNames(app: Hono, query: string): Promise<string[]> {
  const response = await app.request(`/api/admin/leads?${query}`, { headers: adminHeaders() });
  expect(response.status).toBe(200);
  const { items } = (await response.json()) as { items: LeadRecord[] };
  return items.map((lead) => lead.name);
}

async function submitLead(app: Hono, form: Record<string, string>): Promise<{ leadId: string }> {
  const response = await app.request("/api/lead", {
    method: "POST",
    body: JSON.stringify({ visitorId: "visitor_1", siteToken: "dev-site-token", ...form }),
    headers: { "Content-Type": "application/json" },
  });
  expect(response.status).toBe(201);
  return response.json();
}

function createDaos(...conversationIds: string[]): { db: Database; leadDao: ReturnType<typeof createLeadDao> } {
  const db = openDatabase(":memory:");
  const now = new Date().toISOString();
  for (const id of conversationIds) {
    createConversationDao(db).ensure({ id, visitorId: "visitor_1", createdAt: now, updatedAt: now, expiresAt: now });
  }
  return { db, leadDao: createLeadDao(db) };
}

function leadRecord(fields: Partial<LeadRecord>): LeadRecord {
  return {
    id: "lead_1",
    conversationId: "conv_1",
    name: "Ada",
    message: "Please call me",
    source: "janua-widget",
    status: "new",
    notificationStatus: "not_configured",
    createdAt: new Date().toISOString(),
    ...fields,
  };
}
