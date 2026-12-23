import { describe, expect, it } from "vitest";
import { buildPromptMessages } from "../src/chat/prompt-config.js";
import { InMemoryStore } from "../src/db/store.js";
import { buildKnowledgeContext } from "../src/knowledge/knowledge-service.js";

describe("PromptTemplateBuilder", () => {
  it("builds LLM messages from default templates and approved knowledge", () => {
    const store = new InMemoryStore();
    const prompt = buildPromptMessages({
      businessInfo: store.getBusinessInfo(),
      knowledge: buildKnowledgeContext({
        businessInfo: store.getBusinessInfo(),
        qaPairs: store.listQAPairs(),
        userMessage: "What services do you offer?",
      }),
      userMessage: "What services do you offer?",
      history: [{ role: "user", content: "hello", createdAt: new Date().toISOString() }],
    });

    expect(prompt.messages[0]).toMatchObject({ role: "system" });
    expect(prompt.systemPrompt).toContain("Janua Spa");
    expect(prompt.systemPrompt).toContain("Business Info:");
    expect(prompt.messages.map((message) => message.role)).toEqual(["system", "user"]);
    expect(prompt.sources.some((source) => source.type === "qa")).toBe(true);
  });

  it("uses settings overrides for prompt templates", () => {
    const store = new InMemoryStore();
    store.setSetting("prompt.system", "You are the concierge for {{business_name}}.");
    const prompt = buildPromptMessages({
      businessInfo: store.getBusinessInfo(),
      knowledge: buildKnowledgeContext({
        businessInfo: store.getBusinessInfo(),
        qaPairs: store.listQAPairs(),
        userMessage: "hello",
      }),
      userMessage: "hello",
      history: [],
      getSetting: (key) => store.getSetting(key),
    });

    expect(prompt.systemPrompt).toContain("You are the concierge for Janua Spa.");
  });

  it("respects knowledge character budget before prompt rendering", () => {
    const store = new InMemoryStore();
    store.upsertQAPair({
      question: "A very specific long policy question",
      answer: "x".repeat(5_000),
      tags: ["long"],
    });

    const prompt = buildPromptMessages({
      businessInfo: store.getBusinessInfo(),
      knowledge: buildKnowledgeContext({
        businessInfo: store.getBusinessInfo(),
        qaPairs: store.listQAPairs(),
        userMessage: "long policy",
        maxCharacters: 500,
      }),
      userMessage: "long policy",
      history: [],
    });

    expect(prompt.knowledgePrompt.length).toBeLessThanOrEqual(500);
    expect(prompt.systemPrompt).not.toContain("x".repeat(1_000));
  });
});
