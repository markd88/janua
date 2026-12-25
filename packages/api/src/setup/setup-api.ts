import { createRoute, type OpenAPIHono } from "@hono/zod-openapi";
import { ADMIN_SECURITY, errorResponses, jsonBody, jsonResponse } from "../common/http/api-contract.js";
import { createApiRouter } from "../common/http/api-router.js";
import type { SetupService } from "./setup-service.js";
import { setupStatusInputSchema, setupStatusSchema } from "./setup-types.js";

const getSetupStatusRoute = createRoute({
  method: "get",
  path: "/api/admin/setup-status",
  operationId: "getSetupStatus",
  tags: ["Setup"],
  summary: "Get what is still to do on a new installation",
  security: ADMIN_SECURITY,
  responses: {
    200: jsonResponse("The state of the first steps.", setupStatusSchema),
    ...errorResponses(401, 403),
  },
});

const saveSetupStatusRoute = createRoute({
  method: "put",
  path: "/api/admin/setup-status",
  operationId: "saveSetupStatus",
  tags: ["Setup"],
  summary: "Hide the first steps, or show them again",
  security: ADMIN_SECURITY,
  request: { body: jsonBody(setupStatusInputSchema) },
  responses: {
    200: jsonResponse("The state of the first steps.", setupStatusSchema),
    ...errorResponses(400, 401, 403, 413),
  },
});

export function createSetupApi({ setupService }: { setupService: SetupService }): OpenAPIHono {
  const api = createApiRouter();

  api.openapi(getSetupStatusRoute, (c) => c.json(setupService.getStatus(), 200));
  api.openapi(saveSetupStatusRoute, (c) => {
    setupService.setDismissed(c.req.valid("json").isDismissed);
    return c.json(setupService.getStatus(), 200);
  });

  return api;
}
