import { describe, expect, it } from "vitest";
import { normalizeLeadFormConfig } from "../src/lead/lead-types.js";
import { LeadCaptureFlow, parseTriggerWords } from "../src/chat/lead-intent-service.js";
import { createConversationService } from "../src/conversation/conversation-service.js";
import { InMemoryStore } from "../src/db/store.js";
import { createLeadService } from "../src/lead/lead-service.js";
import { createSiteService } from "../src/site/site-service.js";
import { testConfig } from "./test-app.js";

describe("LeadCaptureFlow", () => {
  it("normalizes fixed lead form fields", () => {
    const config = normalizeLeadFormConfig({
      name: { enabled: false, required: false, label: "Full name", placeholder: "Jane" },
      email: { enabled: false, required: false, label: "Email", placeholder: "jane@example.com" },
      phone: { enabled: true, required: true, label: "Phone", placeholder: "Call number" },
      company: { enabled: false, required: true, label: "Company", placeholder: "Company name" },
    });

    expect(config.name).toMatchObject({ enabled: true, required: true, label: "Full name" });
    expect(config.email).toMatchObject({ enabled: true, required: false });
    expect(config.phone).toMatchObject({ enabled: true, required: false });
    expect(config.company).toMatchObject({ enabled: false, required: false });
  });

  it("detects trigger words and deduplicates same email within 24h", async () => {
    const store = new InMemoryStore();
    const flow = new LeadCaptureFlow({ triggerWords: parseTriggerWords('["get a quote"]') });
    const leadService = createLeadService({
      store,
      siteService: createSiteService({ store, config: testConfig() }),
      conversationService: createConversationService({ store }),
      notify: async () => undefined,
      webhookUrl: "",
    });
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
    expect(store.listLeads()).toHaveLength(1);
  });
});
