import { Hono } from "hono";
import { readJsonBody } from "../common/http/json-body.js";
import type { SiteService } from "../site/site-service.js";
import type { ConversationService } from "./conversation-service.js";
import { visitorRequestSchema } from "./conversation-types.js";

const RESTORED_MESSAGE_LIMIT = 50;

export function createConversationApi({
  conversationService,
  siteService,
}: {
  conversationService: ConversationService;
  siteService: SiteService;
}): Hono {
  const api = new Hono();

  api.post("/api/conversation/restore", async (c) => {
    const { siteToken, conversationId, visitorId } = visitorRequestSchema.parse(await readJsonBody(c));

    siteService.assertSiteToken(siteToken);
    const { expiresAt } = conversationService.ensure({ conversationId, visitorId });
    const messages = conversationService.loadRecent({ conversationId, visitorId, limit: RESTORED_MESSAGE_LIMIT });
    return c.json({ conversationId, messages, expiresAt });
  });

  api.get("/api/admin/conversations/:id/messages", (c) =>
    c.json({ messages: conversationService.loadAll(c.req.param("id")) }),
  );

  return api;
}
