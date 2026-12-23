import { describe, expect, it } from "vitest";
import { buildPromptMessages } from "../src/chat/prompt-config.js";
import { openDatabase } from "../src/db/database.js";
import { createSettingsDao } from "../src/site/settings-dao.js";
import { createDemoKnowledgeService } from "./test-app.js";

describe("PromptTemplateBuilder", () => {
  it("builds LLM messages from default templates and approved knowledge", async () => {
    const knowledgeService = createDemoKnowledgeService();
    const prompt = buildPromptMessages({
      businessInfo: knowledgeService.getBusinessInfo(),
      knowledge: (await knowledgeService.buildContext("What services do you offer?")).context,
      userMessage: "What services do you offer?",
      history: [{ role: "user", content: "hello", createdAt: new Date().toISOString() }],
    });

    expect(prompt.messages[0]).toMatchObject({ role: "system" });
    expect(prompt.systemPrompt).toContain("Janua Spa");
    expect(prompt.systemPrompt).toContain("Business Info:");
    expect(prompt.messages.map((message) => message.role)).toEqual(["system", "user"]);
    expect(prompt.sources.some((source) => source.type === "qa")).toBe(true);
  });

  it("uses settings overrides for prompt templates", async () => {
    const knowledgeService = createDemoKnowledgeService();
    const settings = createSettingsDao(openDatabase(":memory:"));
    settings.set("prompt.system", "You are the concierge for {{business_name}}.");
    const prompt = buildPromptMessages({
      businessInfo: knowledgeService.getBusinessInfo(),
      knowledge: (await knowledgeService.buildContext("hello")).context,
      userMessage: "hello",
      history: [],
      getSetting: (key) => settings.get(key),
    });

    expect(prompt.systemPrompt).toContain("You are the concierge for Janua Spa.");
  });

  it("respects knowledge character budget before prompt rendering", async () => {
    const knowledgeService = createDemoKnowledgeService();
    knowledgeService.createQaPair({
      question: "A very specific long policy question",
      answer: "x".repeat(8_000),
      tags: ["long"],
    });

    const prompt = buildPromptMessages({
      businessInfo: knowledgeService.getBusinessInfo(),
      knowledge: (await knowledgeService.buildContext("long policy")).context,
      userMessage: "long policy",
      history: [],
    });

    expect(prompt.knowledgePrompt.length).toBeLessThanOrEqual(8_000);
    expect(prompt.systemPrompt).not.toContain("x".repeat(1_000));
  });
});
