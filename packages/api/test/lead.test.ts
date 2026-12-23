import { describe, expect, it } from "vitest";
import type { LeadRecord } from "../src/lead/lead-types.js";
import { adminHeaders, createTestApp } from "./test-app.js";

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

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ success: true, notificationStatus: "not_configured" });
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

    expect(response.status).toBe(200);
    expect(transcript.status).toBe(200);
    expect(body.messages).toEqual(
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
    expect(body.leads).toHaveLength(1);
    expect(body.pagination).toEqual({ page: 2, limit: 2, total: 3 });
  });

  it("sends configured lead webhooks", async () => {
    const delivered: Array<{ url: string; lead: LeadRecord }> = [];
    const { app } = createTestApp({
      env: { JANUA_LEAD_WEBHOOK_URL: "https://hooks.example/leads" },
      notify: async (url, lead) => {
        delivered.push({ url, lead });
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
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.notificationStatus).toBe("sent");
    expect(delivered).toHaveLength(1);
    expect(delivered[0]).toMatchObject({
      url: "https://hooks.example/leads",
      lead: { name: "Grace", email: "grace@example.com" },
    });
  });

  it("uses the startup-configured lead webhook URL", async () => {
    const delivered: Array<{ url: string; lead: LeadRecord }> = [];
    const { app } = createTestApp({
      env: { JANUA_LEAD_WEBHOOK_URL: "https://hooks.example/startup-configured" },
      notify: async (url, lead) => {
        delivered.push({ url, lead });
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

    expect(response.status).toBe(200);
    expect(delivered[0]?.url).toBe("https://hooks.example/startup-configured");
  });

  it("records failed lead webhook delivery errors", async () => {
    const { app } = createTestApp({
      env: { JANUA_LEAD_WEBHOOK_URL: "https://hooks.example/leads" },
      notify: async () => {
        throw new Error("Webhook returned 500");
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
    const leadsResponse = await app.request("/api/admin/leads", { headers: adminHeaders() });
    const leadsBody = await leadsResponse.json();

    expect(response.status).toBe(200);
    expect(body.notificationStatus).toBe("failed");
    expect(leadsBody.leads[0]).toMatchObject({
      notificationStatus: "failed",
      lastNotifyError: "Webhook returned 500",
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

    expect(optionalContact.status).toBe(200);
  });
});
