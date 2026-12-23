import { createRoute, type OpenAPIHono } from "@hono/zod-openapi";
import { z } from "zod";
import { ADMIN_SECURITY, errorResponses, idParamsSchema, jsonBody, jsonResponse } from "../common/http/api-contract.js";
import { createApiRouter } from "../common/http/api-router.js";
import { pageSchema, paginate, paginationQuerySchema } from "../common/http/pagination.js";
import type { ConversationService } from "./conversation-service.js";
import { conversationMessageSchema, visitorRequestSchema } from "./conversation-types.js";

const restoreConversationRoute = createRoute({
  method: "post",
  path: "/api/conversation/restore",
  operationId: "restoreConversation",
  tags: ["Conversations"],
  summary: "Reopen a returning visitor's conversation",
  description: "Opens the conversation when it does not exist yet.",
  request: { body: jsonBody(visitorRequestSchema.meta({ id: "RestoreConversationRequest" })) },
  responses: {
    200: jsonResponse(
      "The conversation with its latest messages, oldest first.",
      z.object({
        conversationId: z.string(),
        messages: z.array(conversationMessageSchema),
        expiresAt: z.iso.datetime(),
      }),
    ),
    ...errorResponses(400, 401, 413),
  },
});

const listConversationMessagesRoute = createRoute({
  method: "get",
  path: "/api/admin/conversations/{id}/messages",
  operationId: "listConversationMessages",
  tags: ["Conversations"],
  summary: "List a conversation's messages, oldest first",
  description: "The list is empty when there is no such conversation.",
  security: ADMIN_SECURITY,
  request: { params: idParamsSchema, query: paginationQuerySchema },
  responses: {
    200: jsonResponse("One page of messages.", pageSchema(conversationMessageSchema)),
    ...errorResponses(400, 401, 403),
  },
});

export function createConversationApi({
  conversationService,
}: {
  conversationService: ConversationService;
}): OpenAPIHono {
  const api = createApiRouter();

  api.openapi(restoreConversationRoute, (c) => c.json(conversationService.restore(c.req.valid("json")), 200));

  api.openapi(listConversationMessagesRoute, (c) =>
    c.json(paginate(conversationService.loadAll(c.req.valid("param").id), c.req.valid("query")), 200),
  );

  return api;
}
