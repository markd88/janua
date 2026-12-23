import { Hono, type Context } from "hono";
import { streamSSE } from "hono/streaming";
import { readJsonBody } from "../common/http/json-body.js";
import { clientKey, type RateLimitKeyResolver } from "../common/http/rate-limit.js";
import type { ChatService } from "./chat-service.js";
import { chatSchema } from "./chat-types.js";

export function createChatApi({ chatService }: { chatService: ChatService }): Hono {
  const api = new Hono();

  api.post("/api/chat", async (c) => {
    const body = chatSchema.parse(await readJsonBody(c));
    const events = await chatService.runTurn(body);
    return streamSSE(c, async (stream) => {
      for await (const { type, ...data } of events) {
        await stream.writeSSE({ event: type, data: JSON.stringify(data) });
      }
    });
  });

  return api;
}

/** Limits each conversation separately, so one busy visitor does not block the others. */
export function createChatRateLimitKeyResolver(trustProxy: boolean): RateLimitKeyResolver {
  return async (c: Context) => {
    const client = clientKey(c, trustProxy);
    const body = await c.req.raw
      .clone()
      .json()
      .catch(() => null);

    if (!isRateLimitChatBody(body)) return `chat:${client}`;
    return `chat:${body.siteToken}:${body.visitorId}:${body.conversationId}:${client}`;
  };
}

function isRateLimitChatBody(
  value: unknown,
): value is { siteToken: string; visitorId: string; conversationId: string } {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.siteToken === "string" &&
    typeof candidate.visitorId === "string" &&
    typeof candidate.conversationId === "string"
  );
}
