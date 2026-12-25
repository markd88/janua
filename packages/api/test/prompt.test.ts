import { describe, expect, it } from "vitest";
import { buildPromptMessages } from "../src/chat/prompt-config.js";
import { DEFAULT_PROMPTS } from "../src/chat/prompt-templates.js";
import { createDemoKnowledgeService } from "./test-app.js";

describe("PromptTemplateBuilder", () => {
  it("builds LLM messages from default templates and approved knowledge", async () => {
    const knowledgeService = createDemoKnowledgeService();
    const prompt = buildPromptMessages({
      businessInfo: knowledgeService.getBusinessInfo(),
      knowledge: (await knowledgeService.buildContext("What services do you offer?")).context,
      userMessage: "What services do you offer?",
      history: [{ role: "user", content: "hello", createdAt: new Date().toISOString() }],
      prompts: DEFAULT_PROMPTS,
    });

    expect(prompt.messages[0]).toMatchObject({ role: "system" });
    expect(prompt.systemPrompt).toContain("Janua Spa");
    expect(prompt.systemPrompt).toContain("Business Info:");
    expect(prompt.messages.map((message) => message.role)).toEqual(["system", "user"]);
    expect(prompt.sources.some((source) => source.type === "qa")).toBe(true);
  });

  it("uses the prompts it is given", async () => {
    const knowledgeService = createDemoKnowledgeService();
    const prompt = buildPromptMessages({
      businessInfo: knowledgeService.getBusinessInfo(),
      knowledge: (await knowledgeService.buildContext("hello")).context,
      userMessage: "hello",
      history: [],
      prompts: { ...DEFAULT_PROMPTS, system: "You are the concierge for {{business_name}}." },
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
      prompts: DEFAULT_PROMPTS,
    });

    expect(prompt.knowledgePrompt.length).toBeLessThanOrEqual(8_000);
    expect(prompt.systemPrompt).not.toContain("x".repeat(1_000));
  });
});
