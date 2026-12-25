import type { Hono } from "hono";
import { FakeLlmClient } from "../src/clients/llm/fake-client.js";
import type { ChatChunk } from "../src/clients/llm/llm-types.js";

/** Sends what the widget sends, in the conversation `conv_1` unless the body has another. */
export function post(app: Hono, path: string, body: Record<string, string>) {
  return app.request(path, {
    method: "POST",
    body: JSON.stringify({ visitorId: "visitor_1", siteToken: "dev-site-token", conversationId: "conv_1", ...body }),
    headers: { "Content-Type": "application/json" },
  });
}

/** Sends a message and reads the whole answer. */
export async function chat(app: Hono, message: string, body: Record<string, string> = {}): Promise<string> {
  return (await post(app, "/api/chat", { message, ...body })).text();
}

/** Finds every message related, and answers at once. */
export class QuickLlm extends FakeLlmClient {
  override async *chat(): AsyncIterable<ChatChunk> {
    yield { content: JSON.stringify({ related: true, confidence: 1, reason: "Test" }), done: true };
  }
}
