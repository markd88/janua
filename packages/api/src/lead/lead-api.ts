import { createRoute, type OpenAPIHono } from "@hono/zod-openapi";
import { z } from "zod";
import { ADMIN_SECURITY, errorResponses, idParamsSchema, jsonBody, jsonResponse } from "../common/http/api-contract.js";
import { createApiRouter } from "../common/http/api-router.js";
import { pageSchema, paginate, paginationQuerySchema } from "../common/http/pagination.js";
import { visitorRequestSchema } from "../conversation/conversation-types.js";
import type { LeadService } from "./lead-service.js";
import { LEAD_STATUSES, leadSchema, NOTIFICATION_STATUSES } from "./lead-types.js";

const leadSubmissionSchema = visitorRequestSchema
  .extend({
    name: z.string().trim().min(1).max(120),
    email: z.string().trim().email().max(254).or(z.literal("")).optional(),
    phone: z.string().trim().max(256).optional(),
    company: z.string().trim().max(256).optional(),
    message: z.string().trim().min(1).max(2_000),
  })
  .meta({ id: "LeadSubmission" });

const submitLeadRoute = createRoute({
  method: "post",
  path: "/api/lead",
  operationId: "submitLead",
  tags: ["Leads"],
  summary: "Submit the widget's lead form",
  description:
    "A visitor who submits again in the same conversation, or with the same email within 24 hours, " +
    "updates the earlier lead. The response is the same as for a new lead.",
  request: { body: jsonBody(leadSubmissionSchema) },
  responses: {
    201: jsonResponse(
      "The lead is saved.",
      z.object({
        success: z.literal(true),
        leadId: z.string(),
        notificationStatus: z.enum(NOTIFICATION_STATUSES),
      }),
    ),
    ...errorResponses(400, 401, 413),
  },
});

const listLeadsRoute = createRoute({
  method: "get",
  path: "/api/admin/leads",
  operationId: "listLeads",
  tags: ["Leads"],
  summary: "List the leads, newest first",
  security: ADMIN_SECURITY,
  request: { query: paginationQuerySchema },
  responses: { 200: jsonResponse("One page of leads.", pageSchema(leadSchema)), ...errorResponses(400, 401, 403) },
});

const updateLeadStatusRoute = createRoute({
  method: "patch",
  path: "/api/admin/leads/{id}/status",
  operationId: "updateLeadStatus",
  tags: ["Leads"],
  summary: "Change a lead's status",
  security: ADMIN_SECURITY,
  request: {
    params: idParamsSchema,
    body: jsonBody(z.object({ status: z.enum(LEAD_STATUSES) }).meta({ id: "LeadStatusUpdate" })),
  },
  responses: {
    200: jsonResponse("The updated lead.", z.object({ lead: leadSchema })),
    ...errorResponses(400, 401, 403, 404, 413),
  },
});

export function createLeadApi({ leadService }: { leadService: LeadService }): OpenAPIHono {
  const api = createApiRouter();

  api.openapi(submitLeadRoute, async (c) => {
    const { id, notificationStatus } = await leadService.submit(c.req.valid("json"));
    return c.json({ success: true as const, leadId: id, notificationStatus }, 201);
  });

  api.openapi(listLeadsRoute, (c) => c.json(paginate(leadService.list(), c.req.valid("query")), 200));

  api.openapi(updateLeadStatusRoute, (c) =>
    c.json({ lead: leadService.updateStatus(c.req.valid("param").id, c.req.valid("json").status) }, 200),
  );

  return api;
}
