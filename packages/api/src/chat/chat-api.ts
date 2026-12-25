import { createHash } from "node:crypto";
import { createRoute, type OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import { errorResponses, jsonBody } from "../common/http/api-contract.js";
import { createApiRouter } from "../common/http/api-router.js";
import { clientAddressKey, type RateLimitKeyResolver } from "../common/http/rate-limit.js";
import type { ChatService } from "./chat-service.js";
import { chatRequestSchema } from "./chat-types.js";

const CHAT_DESCRIPTION = `Answers with server-sent events. The data of every event is a JSON object:

- \`token\`: \`{ "content": string }\`. The next piece of the answer.
- \`sources\`: \`{ "sources": KnowledgeSource[] }\`. The approved facts the answer was based on, once the answer is complete.
- \`lead\`: \`{ "shouldCapture": true, "reason": "trigger_word" | "ai_judgement" | "answer_limit", "detail"?: string }\`. Sent only when the widget should show the lead form. With \`answer_limit\`, the limit of answers per day is reached, and the \`token\` before it asks for contact details instead of answering.
- \`done\`: \`{ "ok": true, "deduplicated"?: true }\`. The last event of a successful turn. \`deduplicated\` marks the replay of an answer to a message repeated within 30 seconds.
- \`error\`: \`{ "message": string }\`. The last event when the turn fails after the stream has started. The message is fixed; the cause is only logged on the server.

Failures before the stream starts are normal JSON error responses.`;

const sendChatMessageRoute = createRoute({
  method: "post",
  path: "/api/chat",
  operationId: "sendChatMessage",
  tags: ["Chat"],
  summary: "Send a visitor's message and stream the answer",
  description: CHAT_DESCRIPTION,
  request: { body: jsonBody(chatRequestSchema) },
  responses: {
    200: { description: "The stream of events.", content: { "text/event-stream": { schema: z.string() } } },
    ...errorResponses(400, 401, 413),
  },
});

export function createChatApi({ chatService }: { chatService: ChatService }): OpenAPIHono {
  const api = createApiRouter();

  api.openapi(sendChatMessageRoute, async (c) => {
    const events = await chatService.runTurn(c.req.valid("json"));
    return streamSSE(c, async (stream) => {
      for await (const { type, ...data } of events) {
        await stream.writeSSE({ event: type, data: JSON.stringify(data) });
      }
    });
  });

  return api;
}

/**
 * Limits each conversation separately, so one busy visitor does not block the others at the same address.
 * The caller chooses the IDs, so this needs a limit per address in front of it.
 */
export function createChatRateLimitKeyResolver(trustProxy: boolean): RateLimitKeyResolver {
  return async (c: Context) => {
    const client = clientAddressKey(c, trustProxy);
    const body = await c.req.raw
      .clone()
      .json()
      .catch(() => null);

    if (!isRateLimitChatBody(body)) return { key: `chat:${client}` };
    // Hashed, because the IDs are not validated yet and can have any length.
    const ids = JSON.stringify([body.siteToken, body.visitorId, body.conversationId]);
    const conversation = createHash("sha256").update(ids).digest("hex").slice(0, 32);
    return { key: `chat:${conversation}:${client}` };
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
