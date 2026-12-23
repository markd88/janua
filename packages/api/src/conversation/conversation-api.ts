import { Hono } from "hono";
import { readJsonBody } from "../common/http/json-body.js";
import type { ConversationService } from "./conversation-service.js";
import { visitorRequestSchema } from "./conversation-types.js";

export function createConversationApi({ conversationService }: { conversationService: ConversationService }): Hono {
  const api = new Hono();

  api.post("/api/conversation/restore", async (c) => {
    const body = visitorRequestSchema.parse(await readJsonBody(c));
    return c.json(conversationService.restore(body));
  });

  api.get("/api/admin/conversations/:id/messages", (c) =>
    c.json({ messages: conversationService.loadAll(c.req.param("id")) }),
  );

  return api;
}
