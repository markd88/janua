import { describe, expect, it } from "vitest";
import { buildKnowledgeContext } from "../src/knowledge/knowledge-service.js";
import { InMemoryStore } from "../src/db/store.js";

describe("KnowledgeContextBuilder", () => {
  it("returns prompt text and provenance before generation", () => {
    const store = new InMemoryStore();
    const context = buildKnowledgeContext({
      businessInfo: store.getBusinessInfo(),
      qaPairs: store.listQAPairs(),
      userMessage: "What services do you offer?",
    });

    expect(context.promptPart).toContain("Business Info:");
    expect(context.promptPart).toContain("Q&A:");
    expect(context.sources.some((source) => source.type === "qa")).toBe(true);
  });
});
