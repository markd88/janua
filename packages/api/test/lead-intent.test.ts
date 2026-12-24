import { describe, expect, it } from "vitest";
import { LeadCaptureFlow, parseTriggerWords } from "../src/chat/lead-intent-service.js";
import { createLeadDao } from "../src/lead/lead-dao.js";
import { createTestApp } from "./test-app.js";

describe("LeadCaptureFlow", () => {
  it("detects trigger words and deduplicates same email within 24h", async () => {
    const { db, services } = createTestApp();
    const { leadService } = services;
    const flow = new LeadCaptureFlow({ triggerWords: parseTriggerWords('["get a quote"]') });
    const visitor = { conversationId: "conv_1", visitorId: "visitor_1", siteToken: "dev-site-token" };

    expect(flow.shouldCapture("I want to get a quote")).toBe(true);

    const first = await leadService.submit({
      ...visitor,
      name: "Ada",
      email: "ada@example.com",
      message: "Need pricing",
    });
    const second = await leadService.submit({
      ...visitor,
      name: "Ada Lovelace",
      email: "ada@example.com",
      message: "Following up",
    });

    expect(first.isUpdate).toBe(false);
    expect(second.isUpdate).toBe(true);
    expect(createLeadDao(db).list()).toHaveLength(1);
  });
});
