import type { Hono } from "hono";
import { expect } from "vitest";
import type { LeadRecord } from "../src/lead/lead-types.js";

/** Sends the widget's lead form, which must be accepted. */
export async function submitLead(app: Hono, form: Record<string, string>): Promise<{ leadId: string }> {
  const response = await app.request("/api/lead", {
    method: "POST",
    body: JSON.stringify({ visitorId: "visitor_1", siteToken: "dev-site-token", ...form }),
    headers: { "Content-Type": "application/json" },
  });
  expect(response.status).toBe(201);
  return response.json();
}

export function leadRecord(fields: Partial<LeadRecord>): LeadRecord {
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
