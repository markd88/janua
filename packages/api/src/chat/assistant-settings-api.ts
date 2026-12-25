import { createRoute, type OpenAPIHono } from "@hono/zod-openapi";
import { ADMIN_SECURITY, errorResponses, jsonBody, jsonResponse } from "../common/http/api-contract.js";
import { createApiRouter } from "../common/http/api-router.js";
import type { AssistantSettingsService } from "./assistant-settings-service.js";
import {
  assistantSettingsAnswerSchema,
  assistantSettingsSchema,
  DEFAULT_ASSISTANT_SETTINGS,
  type AssistantSettings,
  type AssistantSettingsAnswer,
} from "./assistant-settings-types.js";

const getAssistantSettingsRoute = createRoute({
  method: "get",
  path: "/api/admin/assistant-settings",
  operationId: "getAssistantSettings",
  tags: ["Chat"],
  summary: "Get the prompts and trigger words",
  security: ADMIN_SECURITY,
  responses: {
    200: jsonResponse("The settings in use, and the defaults.", assistantSettingsAnswerSchema),
    ...errorResponses(401, 403),
  },
});

const saveAssistantSettingsRoute = createRoute({
  method: "put",
  path: "/api/admin/assistant-settings",
  operationId: "saveAssistantSettings",
  tags: ["Chat"],
  summary: "Replace the prompts and trigger words",
  description: "Takes effect from the next message on.",
  security: ADMIN_SECURITY,
  request: { body: jsonBody(assistantSettingsSchema) },
  responses: {
    200: jsonResponse("The saved settings, and the defaults.", assistantSettingsAnswerSchema),
    ...errorResponses(400, 401, 403, 413),
  },
});

export function createAssistantSettingsApi({
  assistantSettingsService,
}: {
  assistantSettingsService: AssistantSettingsService;
}): OpenAPIHono {
  const api = createApiRouter();

  api.openapi(getAssistantSettingsRoute, (c) => c.json(toAnswer(assistantSettingsService.get()), 200));
  api.openapi(saveAssistantSettingsRoute, (c) =>
    c.json(toAnswer(assistantSettingsService.save(c.req.valid("json"))), 200),
  );

  return api;
}

function toAnswer(settings: AssistantSettings): AssistantSettingsAnswer {
  return { settings, defaults: DEFAULT_ASSISTANT_SETTINGS };
}
