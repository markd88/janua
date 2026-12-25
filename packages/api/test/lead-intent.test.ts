import { describe, expect, it } from "vitest";
import { decideLeadCapture } from "../src/chat/lead-intent-service.js";
import { FakeLlmClient } from "../src/clients/llm/fake-client.js";
import { DEMO_BUSINESS_INFO } from "../src/knowledge/knowledge-types.js";
import { createLeadDao } from "../src/lead/lead-dao.js";
import { createTestApp } from "./test-app.js";

describe("decideLeadCapture", () => {
  it("detects trigger words and deduplicates same email within 24h", async () => {
    const { db, services } = createTestApp();
    const { leadService } = services;
    const visitor = { conversationId: "conv_1", visitorId: "visitor_1", siteToken: "dev-site-token" };

    const decision = await decideLeadCapture({
      message: "I want to get a quote",
      history: [],
      businessInfo: DEMO_BUSINESS_INFO,
      llm: new FakeLlmClient(),
      triggerWords: ["Get a quote"],
    });
    expect(decision).toEqual({ shouldCapture: true, reason: "trigger_word" });

    const first = leadService.submit({
      ...visitor,
      name: "Ada",
      email: "ada@example.com",
      message: "Need pricing",
    });
    const second = leadService.submit({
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
