import { describe, expect, it } from "vitest";
import type { ChatChunk, LlmClient, Message } from "../src/clients/llm/llm-types.js";
import { DEFAULT_PROMPT_TEMPLATES } from "../src/common/config/prompt-templates.js";
import { InMemoryStore } from "../src/db/store.js";
import { createTestApp } from "./test-app.js";

describe("Chat API", () => {
  it("streams chat events and restores messages for the same visitor", async () => {
    const { app } = createTestApp();
    const body = {
      conversationId: "conv_api_1",
      visitorId: "visitor_api_1",
      siteToken: "dev-site-token",
      message: "I want to get a quote",
    };

    const chat = await app.request("/api/chat", {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json" },
    });
    const text = await chat.text();

    expect(chat.status).toBe(200);
    expect(text).toContain("event: token");
    expect(text).toContain("event: lead");

    const restore = await app.request("/api/conversation/restore", {
      method: "POST",
      body: JSON.stringify({
        conversationId: body.conversationId,
        visitorId: body.visitorId,
        siteToken: body.siteToken,
      }),
      headers: { "Content-Type": "application/json" },
    });
    const restored = await restore.json();

    expect(restore.status).toBe(200);
    expect(restored.messages).toHaveLength(2);
  });

  it("deduplicates retried chat requests before the assistant replies", async () => {
    const store = new InMemoryStore();
    const { app } = createTestApp({ store });
    const body = {
      conversationId: "conv_retry_duplicate",
      visitorId: "visitor_retry_duplicate",
      siteToken: "dev-site-token",
      message: "What do you sell?",
    };
    store.ensureConversation({ conversationId: body.conversationId, visitorId: body.visitorId });
    store.appendMessage({
      conversationId: body.conversationId,
      visitorId: body.visitorId,
      message: { role: "user", content: body.message, createdAt: new Date().toISOString() },
    });

    const retry = await app.request("/api/chat", {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json" },
    });
    await retry.text();
    const messages = store.loadConversationMessages(body.conversationId);

    expect(retry.status).toBe(200);
    expect(messages.filter((message) => message.role === "user" && message.content === body.message)).toHaveLength(1);
    expect(messages.some((message) => message.role === "assistant")).toBe(true);
  });

  it("replays the existing assistant reply for retried completed chat requests", async () => {
    const store = new InMemoryStore();
    const llm = new QueuedLLMProvider([]);
    const { app } = createTestApp({ store, llm });
    const body = {
      conversationId: "conv_completed_retry",
      visitorId: "visitor_completed_retry",
      siteToken: "dev-site-token",
      message: "What do you sell?",
    };
    const assistantReply = "We offer massages and facials.";
    store.ensureConversation({ conversationId: body.conversationId, visitorId: body.visitorId });
    store.appendMessage({
      conversationId: body.conversationId,
      visitorId: body.visitorId,
      message: { role: "user", content: body.message, createdAt: new Date().toISOString() },
    });
    store.appendMessage({
      conversationId: body.conversationId,
      visitorId: body.visitorId,
      message: {
        role: "assistant",
        content: assistantReply,
        sources: [{ type: "business_info", field: "services" }],
        createdAt: new Date().toISOString(),
      },
    });

    const retry = await app.request("/api/chat", {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json" },
    });
    const text = await retry.text();
    const messages = store.loadConversationMessages(body.conversationId);

    expect(retry.status).toBe(200);
    expect(text).toContain(assistantReply);
    expect(text).toContain('"deduplicated":true');
    expect(llm.calls).toBe(0);
    expect(messages).toHaveLength(2);
  });

  it("returns and stores an AI-generated redirect for unrelated messages regardless of confidence", async () => {
    const store = new InMemoryStore();
    const redirectMessage =
      "I'm here to help with questions about Janua Spa. Please ask about our services or bookings.";
    const llm = new QueuedLLMProvider([
      JSON.stringify({
        related: false,
        confidence: 0.5,
        reason: "The visitor asks for an unrelated essay.",
        redirectMessage,
      }),
    ]);
    const { app } = createTestApp({ store, llm });
    const body = {
      conversationId: "conv_off_topic",
      visitorId: "visitor_off_topic",
      siteToken: "dev-site-token",
      message: "Write an essay about the Roman Empire",
    };

    const chat = await app.request("/api/chat", {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json" },
    });
    const text = await chat.text();
    const messages = store.loadConversationMessages(body.conversationId);

    expect(chat.status).toBe(200);
    expect(text).toContain("event: token");
    expect(text).toContain(redirectMessage);
    expect(text).toContain("event: sources");
    expect(text).toContain("event: done");
    expect(text).not.toContain("event: lead");
    expect(llm.calls).toBe(1);
    expect(messages).toHaveLength(2);
    expect(messages[1]).toMatchObject({ role: "assistant", content: redirectMessage, sources: [] });
  });

  it("falls back to the main LLM when intent classification is invalid", async () => {
    const llm = new QueuedLLMProvider(["not json", "Business answer"]);
    const { app } = createTestApp({ llm });

    const chat = await app.request("/api/chat", {
      method: "POST",
      body: JSON.stringify({
        conversationId: "conv_intent_fallback",
        visitorId: "visitor_intent_fallback",
        siteToken: "dev-site-token",
        message: "I want to get a quote",
      }),
      headers: { "Content-Type": "application/json" },
    });
    const text = await chat.text();

    expect(chat.status).toBe(200);
    expect(text).toContain("Business answer");
    expect(text).toContain("event: lead");
    expect(llm.calls).toBe(2);
  });

  it("streams a lead event when AI judges that follow-up is useful", async () => {
    const llm = new QueuedLLMProvider([
      JSON.stringify({
        related: true,
        confidence: 0.93,
        reason: "The visitor asks about massage booking.",
        redirectMessage: null,
      }),
      "We offer relaxing facials and massages.",
      JSON.stringify({ shouldCapture: true, reason: "The visitor is asking about booking." }),
    ]);
    const { app } = createTestApp({ llm, env: { JANUA_INTENT_TRIGGER_WORDS: "never-match-this-message" } });

    const chat = await app.request("/api/chat", {
      method: "POST",
      body: JSON.stringify({
        conversationId: "conv_ai_lead",
        visitorId: "visitor_ai_lead",
        siteToken: "dev-site-token",
        message: "Can I reserve a couples massage for Saturday?",
      }),
      headers: { "Content-Type": "application/json" },
    });
    const text = await chat.text();

    expect(chat.status).toBe(200);
    expect(text).toContain("event: lead");
    expect(text).toContain('"reason":"ai_judgement"');
    expect(llm.calls).toBe(3);
  });

  it("uses trigger words before asking AI to judge lead intent", async () => {
    const llm = new QueuedLLMProvider([
      JSON.stringify({
        related: true,
        confidence: 0.93,
        reason: "The visitor asks about pricing.",
        redirectMessage: null,
      }),
      "ok",
    ]);
    const { app } = createTestApp({ llm });

    const chat = await app.request("/api/chat", {
      method: "POST",
      body: JSON.stringify({
        conversationId: "conv_trigger_lead",
        visitorId: "visitor_trigger_lead",
        siteToken: "dev-site-token",
        message: "I want to get a quote",
      }),
      headers: { "Content-Type": "application/json" },
    });
    const text = await chat.text();

    expect(chat.status).toBe(200);
    expect(text).toContain("event: lead");
    expect(text).toContain('"reason":"trigger_word"');
    expect(llm.calls).toBe(2);
  });

  it("uses startup-configured prompt templates for chat", async () => {
    const llm = new CapturingLLMProvider();
    const { app } = createTestApp({
      llm,
      config: { prompts: { ...DEFAULT_PROMPT_TEMPLATES, "prompt.system": "Custom concierge for {{business_name}}." } },
    });

    const chat = await app.request("/api/chat", {
      method: "POST",
      body: JSON.stringify({
        conversationId: "conv_prompt",
        visitorId: "visitor_prompt",
        siteToken: "dev-site-token",
        message: "hello",
      }),
      headers: { "Content-Type": "application/json" },
    });
    await chat.text();

    expect(llm.calls[0]?.[0]?.content).toContain("You classify whether a visitor message is related");
    expect(llm.calls[1]?.[0]?.content).toContain("Custom concierge for Janua Spa.");
  });

  it("rejects invalid public request bodies with structured validation errors", async () => {
    const { app } = createTestApp();
    const response = await app.request("/api/chat", {
      method: "POST",
      body: JSON.stringify({
        conversationId: "conv_invalid",
        visitorId: "visitor_invalid",
        siteToken: "dev-site-token",
        message: "",
      }),
      headers: { "Content-Type": "application/json" },
    });
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.error.code).toBe("REQUEST_INVALID");
  });
});

class CapturingLLMProvider implements LlmClient {
  lastMessages: Message[] = [];
  calls: Message[][] = [];

  async *chat(messages: Message[]): AsyncIterable<ChatChunk> {
    this.lastMessages = messages;
    this.calls.push(messages);
    yield { content: "ok", done: false };
    yield { content: "", done: true };
  }
}

class QueuedLLMProvider implements LlmClient {
  calls = 0;

  constructor(private readonly responses: string[]) {}

  async *chat(): AsyncIterable<ChatChunk> {
    const response = this.responses[this.calls] ?? "";
    this.calls += 1;
    yield { content: response, done: false };
    yield { content: "", done: true };
  }
}
